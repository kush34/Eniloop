'use client';

/*
 * Adapted from Rare UI Toast (https://www.rareui.com/components/toast).
 * MIT + Commons Clause License Condition v1.0 + Attribution
 *
 * Copyright (c) 2026 Swami Malode
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of
 * this software and associated documentation files (the "Software"), to deal in
 * the Software without restriction, including without limitation the rights to
 * use, copy, modify, merge, publish, and distribute the Software as part of an
 * application, website, or product, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * Attribution Requirement
 *
 * Any project that ships any part of the Software must credit Rare UI with a
 * visible link to https://rareui.com, placed where a visitor or user can find it,
 * such as a site footer, an about page, a credits screen or a README. The credit
 * and the copyright notice above must not be removed from the source you copied.
 *
 * Commons Clause Restriction
 *
 * You may use this Software, including for any commercial purpose, so long as you
 * do not sell, sublicense, or redistribute the components themselves, whether
 * alone, in a bundle, or as a ported version.
 *
 * No Warranty
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { getSvgPath } from 'figma-squircle';
import { motion, useReducedMotion } from 'motion/react';
import { Toaster as Sonner, toast as sonner } from 'sonner';

const padding = 10;
const tileSize = 36;
const tileRadius = 11;
const cardRadius = tileRadius + padding;
const arrival = 0.32;

function squircle(width: number, height: number, radius: number) {
  return getSvgPath({ width, height, cornerRadius: radius, cornerSmoothing: 1 });
}

const tileClip = `path('${squircle(tileSize, tileSize, tileRadius)}')`;

function SuccessIcon() {
  const reduced = useReducedMotion();
  return <motion.span
    aria-hidden="true"
    className="rare-toast-icon"
    initial={reduced ? false : { scale: 0.85, opacity: 0 }}
    animate={{ scale: 1, opacity: 1 }}
    transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 320, damping: 36, delay: arrival - 0.08 }}
    style={{ width: tileSize, height: tileSize, clipPath: tileClip }}
  >
    <motion.svg
      width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"
      initial={reduced ? false : { scale: 0.4, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 520, damping: 30, delay: arrival }}
    >
      <motion.path
        d="M6 12.5l4 4 8-9"
        initial={reduced ? false : { pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={reduced ? { duration: 0 } : { duration: 0.3, delay: arrival + 0.1, ease: 'easeOut' }}
      />
    </motion.svg>
  </motion.span>;
}

export type ToastAction = { label: string; onClick: () => void };

function ToastCard({ id, title, href, action }: { id: string | number; title: string; href?: string; action?: ToastAction }) {
  const card = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useLayoutEffect(() => {
    const element = card.current;
    if (!element) return;
    // Layout dimensions stay stable when Sonner scales the stack.
    const observer = new ResizeObserver(() => setSize({ width: element.offsetWidth, height: element.offsetHeight }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const { width, height } = size;
  const outline = width > 0 ? squircle(width, height, cardRadius) : null;
  return <div className="rare-toast">
    <div ref={card} className="rare-toast-card" style={{ padding, borderRadius: cardRadius, clipPath: outline ? `path('${outline}')` : undefined }}>
      {outline && <svg aria-hidden="true" className="rare-toast-outline" width={width} height={height}>
        <path d={outline} fill="none" strokeWidth="2"/>
      </svg>}
      <div className="rare-toast-content">
        <SuccessIcon/>
        {href ? <Link href={href} prefetch={false} onClick={() => sonner.dismiss(id)}>{title}</Link> : <span>{title}</span>}
        {action && <button type="button" className="rare-toast-action" onClick={() => { sonner.dismiss(id); action.onClick(); }}>{action.label}</button>}
      </div>
    </div>
    <button type="button" className="rare-toast-close" aria-label="Dismiss notification" onClick={() => sonner.dismiss(id)}>
      <svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
        <path d="M7 7l10 10M17 7L7 17"/>
      </svg>
    </button>
  </div>;
}

export function showSuccessToast(title: string, id: string, href?: string, action?: ToastAction) {
  sonner.custom(toastId => <ToastCard id={toastId} title={title} href={href} action={action}/>, { id });
}

const subscribe = () => () => {};

export function Toaster() {
  const mounted = useSyncExternalStore(subscribe, () => true, () => false);
  if (!mounted) return null;

  return createPortal(
    <Sonner position="bottom-right" offset={24} gap={10} duration={7000} toastOptions={{ unstyled: true }}/>,
    document.body,
  );
}
