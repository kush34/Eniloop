'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import type { HomeComposer, HomeWorkspace, ProjectComposerResponse } from '../lib/home-data';

const freshFor = 60_000;
const idleDelay = 500;

type ProjectRead = { data?: HomeComposer; failed: boolean; readAt: number };
type ProjectCache = { csrf: string; projects: Map<number, ProjectRead>; models?: string[]; modelFailed?: boolean };

export function useHomeProjectData(workspace: HomeWorkspace | undefined, enabled: boolean, foreground: RefObject<boolean>, composerBusy: RefObject<boolean>, revision: number) {
  const csrf = workspace?.csrf;
  const activeId = workspace?.repository.id;
  const availableIds = workspace?.repositories.map(repo => repo.id).join(',') ?? '';
  const [snapshot, setSnapshot] = useState<ProjectCache>();
  const cache = useRef<ProjectCache | undefined>(undefined);

  useEffect(() => {
    if (!csrf || cache.current?.csrf !== csrf) {
      cache.current = csrf ? { csrf, projects: new Map() } : undefined;
      setSnapshot(cache.current);
    }
    if (!enabled || !csrf || activeId === undefined || !cache.current) return;

    const controller = new AbortController();
    const current = cache.current;
    const allowed = new Set(availableIds.split(',').filter(Boolean).map(Number));
    const snapshotCache = () => setSnapshot({ ...current, projects: new Map(current.projects) });
    for (const id of current.projects.keys()) {
      if (!allowed.has(id) && id !== activeId) current.projects.delete(id);
    }
    snapshotCache();

    let timer: number | undefined;
    let idle: number | undefined;
    const queue = [...allowed].filter(id => id !== activeId && !current.projects.has(id));

    async function load(id: number, priority: 'high' | 'low') {
      const previous = current.projects.get(id);
      try {
        const response = await fetch(`/api/home?composer_repository=${id}`, {
          signal: controller.signal, cache: 'no-store', priority,
        });
        if (controller.signal.aborted) return;
        if (!response.ok) {
          if (response.status === 401 || response.status === 403) current.projects.delete(id);
          throw new Error('Unable to load project data.');
        }
        const result: ProjectComposerResponse = await response.json();
        if (controller.signal.aborted) return;
        if (result.repositoryId !== id || result.csrf !== csrf || !result.composer) {
          current.projects.clear();
          current.models = undefined;
          throw new Error('Project data no longer belongs to this session.');
        }
        const data = result.composer;
        current.projects.set(id, {
          data: {
            ...data,
            issues: data.issueError ? previous?.data?.issues ?? [] : data.issues,
            files: data.fileError ? previous?.data?.files ?? [] : data.files,
          },
          failed: false, readAt: Date.now(),
        });
      } catch {
        if (controller.signal.aborted) return;
        current.projects.set(id, { data: current.projects.get(id)?.data, failed: true, readAt: Date.now() });
      }
      if (!controller.signal.aborted) snapshotCache();
    }

    function warmNext() {
      if (controller.signal.aborted || !queue.length) return;
      timer = window.setTimeout(() => {
        const next = () => {
          if (controller.signal.aborted) return;
          if (foreground.current || composerBusy.current || document.visibilityState !== 'visible') {
            warmNext();
            return;
          }
          const id = queue.shift()!;
          void load(id, 'low').then(warmNext);
        };
        if ('requestIdleCallback' in window) idle = window.requestIdleCallback(next);
        else next();
      }, idleDelay);
    }

    async function loadModels() {
      if (current.models) return;
      try {
        const response = await fetch('/api/home?composer_models=1', { signal: controller.signal, cache: 'no-store' });
        if (!response.ok) throw new Error('Unable to load models.');
        const result = await response.json();
        if (controller.signal.aborted) return;
        if (result.csrf !== csrf || !Array.isArray(result.models)) throw new Error('Models are unavailable.');
        current.models = result.models;
        current.modelFailed = false;
      } catch {
        if (controller.signal.aborted) return;
        current.modelFailed = true;
      }
      snapshotCache();
    }

    const entry = current.projects.get(activeId);
    const stale = !entry || entry.failed || entry.data?.issueError || entry.data?.fileError || Date.now() - entry.readAt >= freshFor;
    void Promise.all([stale ? load(activeId, 'high') : undefined, loadModels()]).then(warmNext);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
      if (idle !== undefined) window.cancelIdleCallback(idle);
    };
  }, [activeId, availableIds, composerBusy, csrf, enabled, foreground, revision]);

  const visible = snapshot?.csrf === csrf ? snapshot : undefined;
  const project = activeId !== undefined ? visible?.projects.get(activeId) : undefined;
  return { data: project?.data, failed: !!project?.failed, models: visible?.models, modelFailed: !!visible?.modelFailed };
}
