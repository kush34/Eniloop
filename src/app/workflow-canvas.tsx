'use client';

import { useMemo, useState } from 'react';
import dagre from '@dagrejs/dagre';
import {
  Background, Controls, Handle, MarkerType, Position, ReactFlow,
  type Connection, type Edge, type Node, type NodeProps, type OnNodesChange, type XYPosition
} from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import { stepLabels, stepOutputs, type Step, type StepType, type Workflow } from '../worker/workflows/workflows.ts';
import { Icon } from './sidebar';
import type { NodeState } from '../lib/workflow-progress';

export const nodeWidth = 184, nodeHeight = 96;
export const stepIcons: Record<StepType, string> = {
  trigger: 'Tickets', classify: 'Loops', 'github-issue': 'Tickets', agent: 'Executions', check: 'Verification', replay: 'Loops', approval: 'Rules', pr: 'Connectors'
};
type StepNode = Node<Step & { executionState?: NodeState }, 'step'>;
export type StepEdge = Workflow['edges'][number];

function CanvasNode({ data, selected }: NodeProps<StepNode>) {
  const outputs = stepOutputs(data.type);
  return <div className="workflow-node" data-selected={selected} data-execution-state={data.executionState?.replaceAll(' ', '-')}>
    {data.type !== 'trigger' && <Handle id="input" type="target" position={Position.Left} aria-label="Input"/>}
    <Icon name={stepIcons[data.type]}/><strong title={data.name}>{data.name || 'Untitled step'}</strong>
    <small>{stepLabels[data.type]}</small>
    {data.executionState && <small className="workflow-node-state">{data.executionState}</small>}
    {outputs.map((port, index) => <Handle key={port} id={port} type="source" position={Position.Right}
      style={outputs.length > 1 ? { top: index === 0 ? '35%' : '65%' } : undefined}
      className={`workflow-handle-${port}`} aria-label={`${port} output`} title={port}/>)}
  </div>;
}

const nodeTypes = { step: CanvasNode };
const portColors = { next: 'var(--muted-foreground)', pass: 'var(--success)', fail: 'var(--warning)' };

function layoutSteps(workflow: Workflow, rankdir: 'LR' | 'TB') {
  const graph = new dagre.graphlib.Graph();
  graph.setGraph({ rankdir, ranksep: 80, nodesep: 40, marginx: 36, marginy: 36 });
  graph.setDefaultEdgeLabel(() => ({}));
  for (const step of workflow.nodes) graph.setNode(step.id, { width: nodeWidth, height: nodeHeight });
  for (const edge of workflow.edges) graph.setEdge(edge.from, edge.to);
  dagre.layout(graph);
  return workflow.nodes.map(step => {
    const { x, y } = graph.node(step.id);
    return { ...step, x: Math.round(x - nodeWidth / 2), y: Math.round(y - nodeHeight / 2) };
  });
}

export function arrangeSteps(workflow: Workflow) {
  const horizontal = layoutSteps(workflow, 'LR');
  return horizontal.some(step => step.x > 2400 || step.y > 1400) ? layoutSteps(workflow, 'TB') : horizontal;
}

export function workflowEdge(connection: Pick<Connection, 'source' | 'target'> & { sourceHandle?: string | null }): StepEdge | undefined {
  const port = connection.sourceHandle;
  if (port === 'next' || port === 'pass' || port === 'fail') return { from: connection.source, to: connection.target, port };
}

export function canConnect(workflow: Workflow, { from, to, port }: StepEdge) {
  const source = workflow.nodes.find(step => step.id === from);
  const target = workflow.nodes.find(step => step.id === to);
  if (!source || !target || target.type === 'trigger' || !stepOutputs(source.type).includes(port)) return false;

  const reached = new Set<string>();
  const queue = [to];
  while (queue.length) {
    const step = queue.pop()!;
    if (step === from) return false;
    if (reached.has(step)) continue;
    reached.add(step);
    for (const edge of workflow.edges) if (edge.from === step) queue.push(edge.to);
  }
  return true;
}

type Props = {
  workflow: Workflow;
  selected?: string;
  historical: boolean;
  onSelect: (id: string) => void;
  onPositions: (positions: Map<string, XYPosition>) => void;
  onConnect: (edge: StepEdge) => void;
  executionStates?: Record<string, NodeState>;
};

export function WorkflowCanvas({ workflow, selected, historical, onSelect, onPositions, onConnect, executionStates }: Props) {
  const [dragPositions, setDragPositions] = useState(() => new Map<string, XYPosition>());
  const workflowNodes = useMemo<StepNode[]>(() => workflow.nodes.map(step => ({
    id: step.id, type: 'step', position: { x: step.x, y: step.y }, data: { ...step, executionState: executionStates?.[step.id] },
    width: nodeWidth, height: executionStates ? 112 : nodeHeight, selected: step.id === selected,
    ariaLabel: `${step.name || 'Untitled step'}, ${stepLabels[step.type]}${executionStates ? `, ${executionStates[step.id]}` : ''}`
  })), [workflow.nodes, selected, executionStates]);
  const nodes = useMemo(() => dragPositions.size ? workflowNodes.map(node => {
    const position = dragPositions.get(node.id);
    return position ? { ...node, position, dragging: true } : node;
  }) : workflowNodes, [workflowNodes, dragPositions]);
  const edges = useMemo<Edge[]>(() => workflow.edges.map(edge => ({
    id: `${edge.from}:${edge.port}`, source: edge.from, target: edge.to,
    sourceHandle: edge.port, targetHandle: 'input', type: historical ? 'smoothstep' : 'default',
    label: edge.port === 'next' ? undefined : edge.port,
    labelStyle: { fill: 'var(--foreground)', fontSize: 11 }, labelBgStyle: { fill: 'var(--background)' },
    style: { stroke: portColors[edge.port], strokeWidth: 1.5, strokeDasharray: edge.port === 'fail' ? '5 3' : undefined },
    markerEnd: { type: MarkerType.ArrowClosed, color: portColors[edge.port] }
  })), [workflow.edges, historical]);

  const updateNodes: OnNodesChange<StepNode> = changes => {
    const dragging = new Map<string, XYPosition>();
    const positions = new Map<string, XYPosition>();
    for (const change of changes) {
      if (change.type === 'select' && change.selected) onSelect(change.id);
      if (historical || change.type !== 'position' || !change.position) continue;
      if (change.dragging) dragging.set(change.id, change.position);
      else {
        positions.set(change.id, {
          x: Math.round(change.position.x),
          y: Math.round(change.position.y)
        });
      }
    }
    if (positions.size) onPositions(positions);
    if (dragging.size || positions.size) setDragPositions(current => {
      if (!current.size && !dragging.size) return current;
      const next = new Map([...current, ...dragging]);
      for (const id of positions.keys()) next.delete(id);
      return next;
    });
  };

  return <div className="workflow-viewport" role="region" aria-label="Workflow canvas">
    <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes}
      onNodesChange={updateNodes} onNodeClick={(_, node) => onSelect(node.id)}
      nodesDraggable={!historical} nodesConnectable={!historical} edgesFocusable={false} selectNodesOnDrag={false}
      nodesFocusable={!executionStates} elementsSelectable={!executionStates} zoomOnScroll={!executionStates}
      deleteKeyCode={null} multiSelectionKeyCode={null} minZoom={0.025} maxZoom={1.3}
      fitView fitViewOptions={{ maxZoom: 1 }} proOptions={{ hideAttribution: true }}
      isValidConnection={connection => {
        const edge = workflowEdge(connection);
        return !!edge && canConnect(workflow, edge);
      }}
      onConnect={connection => { const edge = workflowEdge(connection); if (edge) onConnect(edge); }}>
      <Background color="var(--border)" gap={20}/>
      {executionStates && <Controls showInteractive={false}/>}
    </ReactFlow>
  </div>;
}
