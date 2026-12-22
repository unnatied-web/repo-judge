'use client';

import { useMemo, useState } from 'react';
import { GitFork } from 'lucide-react';
import {
  Background,
  Controls,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { DependencyGraphResult, GraphNodeReport } from '@/lib/types';

interface DependencyGraphProps {
  graph: DependencyGraphResult;
}

const MAX_NODES_PER_ROW = 5;
const COL_SPACING = 224;
const SUB_ROW_SPACING = 104;
const LAYER_GAP = 136;

function getShortName(filePath: string): string {
  const idx = filePath.lastIndexOf('/');
  return idx === -1 ? filePath : filePath.slice(idx + 1);
}

function getFolderHint(filePath: string): string {
  const idx = filePath.lastIndexOf('/');
  return idx === -1 ? 'root' : filePath.slice(0, idx);
}

function getNodeVisuals(node: GraphNodeReport): {
  border: string;
  accent: string;
  badgeBg: string;
  badgeText: string;
  badge: string;
  dashed: boolean;
} {
  if (node.inCycle) {
    return {
      border: 'var(--danger-fg)',
      accent: 'var(--danger-fg)',
      badgeBg: 'var(--danger-subtle)',
      badgeText: 'var(--danger-fg)',
      badge: 'Cycle',
      dashed: false,
    };
  }
  if (node.isOrphan) {
    return {
      border: 'var(--attention-fg)',
      accent: 'var(--attention-fg)',
      badgeBg: 'var(--attention-subtle)',
      badgeText: 'var(--attention-fg)',
      badge: 'Orphan',
      dashed: true,
    };
  }
  if (node.isEntryPoint) {
    return {
      border: 'var(--success-border)',
      accent: 'var(--success-fg)',
      badgeBg: 'var(--success-subtle)',
      badgeText: 'var(--success-fg)',
      badge: 'Entry',
      dashed: false,
    };
  }
  return {
    border: 'var(--border-default)',
    accent: 'var(--fg-subtle)',
    badgeBg: 'var(--bg-subtle)',
    badgeText: 'var(--fg-muted)',
    badge: 'Module',
    dashed: false,
  };
}

/**
 * Layered BFS layout with sub-row wrapping (max 5 nodes per row) so wide repos
 * stay readable without clipping horizontally.
 */
function buildLayout(graph: DependencyGraphResult): {
  nodes: Node[];
  edges: Edge[];
} {
  const adjacency = new Map<string, string[]>();
  for (const n of graph.nodes) {
    adjacency.set(n.path, []);
  }
  for (const e of graph.edges) {
    adjacency.get(e.source)?.push(e.target);
  }

  const layerMap = new Map<string, number>();
  const queue: string[] = [];
  let head = 0;

  const entryNodes = graph.nodes.filter((n) => n.isEntryPoint);
  const seeds =
    entryNodes.length > 0
      ? entryNodes
      : graph.nodes.filter((n) => n.inDegree === 0 && !n.isOrphan);

  for (const seed of seeds) {
    if (!layerMap.has(seed.path)) {
      layerMap.set(seed.path, 0);
      queue.push(seed.path);
    }
  }

  while (head < queue.length) {
    const current = queue[head++];
    const currentLayer = layerMap.get(current) ?? 0;
    const neighbors = adjacency.get(current) ?? [];

    for (const next of neighbors) {
      if (!layerMap.has(next)) {
        layerMap.set(next, currentLayer + 1);
        queue.push(next);
      }
    }
  }

  let maxLayer = 0;
  for (const lvl of layerMap.values()) {
    if (lvl > maxLayer) maxLayer = lvl;
  }

  const disconnected = graph.nodes.filter(
    (n) => !layerMap.has(n.path) && !n.isOrphan
  );
  if (disconnected.length > 0) {
    const islandLayer = layerMap.size > 0 ? maxLayer + 1 : 0;
    for (const n of disconnected) {
      layerMap.set(n.path, islandLayer);
    }
    maxLayer = islandLayer;
  }

  const orphanNodes = graph.nodes.filter((n) => n.isOrphan);
  if (orphanNodes.length > 0) {
    const orphanLayer = layerMap.size > 0 ? maxLayer + 1 : 0;
    for (const n of orphanNodes) {
      if (!layerMap.has(n.path)) {
        layerMap.set(n.path, orphanLayer);
      }
    }
  }

  const rows = new Map<number, GraphNodeReport[]>();
  for (const n of graph.nodes) {
    const lvl = layerMap.get(n.path) ?? 0;
    const bucket = rows.get(lvl) ?? [];
    bucket.push(n);
    rows.set(lvl, bucket);
  }

  const sortedLayers = Array.from(rows.keys()).sort((a, b) => a - b);
  const flowNodes: Node[] = [];
  let currentY = 0;

  for (let layerIdx = 0; layerIdx < sortedLayers.length; layerIdx++) {
    const layerNodes = rows.get(sortedLayers[layerIdx]) ?? [];
    layerNodes.sort((a, b) => {
      if (a.inCycle !== b.inCycle) return a.inCycle ? -1 : 1;
      if (a.inDegree !== b.inDegree) return b.inDegree - a.inDegree;
      return a.path.localeCompare(b.path);
    });

    const subRowCount = Math.ceil(layerNodes.length / MAX_NODES_PER_ROW);

    for (let subIdx = 0; subIdx < subRowCount; subIdx++) {
      const chunk = layerNodes.slice(
        subIdx * MAX_NODES_PER_ROW,
        (subIdx + 1) * MAX_NODES_PER_ROW
      );
      const startX = -((chunk.length - 1) * COL_SPACING) / 2;

      for (let colIdx = 0; colIdx < chunk.length; colIdx++) {
        const n = chunk[colIdx];
        const v = getNodeVisuals(n);

        flowNodes.push({
          id: n.path,
          position: {
            x: startX + colIdx * COL_SPACING,
            y: currentY,
          },
          sourcePosition: Position.Bottom,
          targetPosition: Position.Top,
          data: {
            label: (
              <div className="text-left leading-tight">
                <div className="flex items-center gap-1.5">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: v.accent }}
                  />
                  <span className="truncate font-mono text-xs font-semibold text-[var(--fg-default)]">
                    {getShortName(n.path)}
                  </span>
                </div>
                <div className="mt-1 truncate font-mono text-[10px] text-[var(--fg-muted)]">
                  {getFolderHint(n.path)}
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[10px] text-[var(--fg-subtle)]">
                  <span>
                    in {n.inDegree} · out {n.outDegree}
                  </span>
                  <span
                    className="rounded px-1.5 py-0.5 text-[9px] font-medium"
                    style={{
                      backgroundColor: v.badgeBg,
                      color: v.badgeText,
                    }}
                  >
                    {v.badge}
                  </span>
                </div>
              </div>
            ),
          },
          style: {
            width: 194,
            padding: '8px 10px',
            borderRadius: 6,
            border: `1.5px ${v.dashed ? 'dashed' : 'solid'} ${v.border}`,
            background: 'var(--bg-canvas)',
            color: 'var(--fg-default)',
            cursor: 'pointer',
            boxShadow: 'none',
          },
        });
      }

      currentY += subIdx < subRowCount - 1 ? SUB_ROW_SPACING : LAYER_GAP;
    }
  }

  const flowEdges: Edge[] = graph.edges.map((e) => ({
    id: `${e.source}->${e.target}`,
    source: e.source,
    target: e.target,
    animated: e.isCycle,
    markerEnd: {
      type: MarkerType.ArrowClosed,
      color: e.isCycle ? 'var(--danger-fg)' : 'var(--edge-default)',
      width: 15,
      height: 15,
    },
    style: {
      stroke: e.isCycle ? 'var(--danger-fg)' : 'var(--edge-default)',
      strokeWidth: e.isCycle ? 2.2 : 1.3,
    },
  }));

  return { nodes: flowNodes, edges: flowEdges };
}

export default function DependencyGraph({ graph }: DependencyGraphProps) {
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const { nodes, edges } = useMemo(() => buildLayout(graph), [graph]);

  const selectedNode =
    graph.nodes.find((n) => n.path === selectedPath) ?? null;

  return (
    <div className="overflow-hidden rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)]">
      {/* GitHub Box Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-default)] bg-[var(--bg-subtle)] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <GitFork className="h-4 w-4 text-[var(--fg-muted)]" />
          <h2 className="text-sm font-semibold text-[var(--fg-default)]">
            Dependency Graph
          </h2>
          <span className="font-mono text-xs text-[var(--fg-muted)]">
            {graph.nodes.length} files · {graph.edges.length} imports ·{' '}
            {graph.cycles.length} cycles · {graph.orphans.length} orphans
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--fg-muted)]">
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[var(--success-fg)]" />
            Entry
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[var(--fg-subtle)]" />
            Module
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[var(--attention-fg)]" />
            Orphan
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[var(--danger-fg)]" />
            Cycle
          </span>
        </div>
      </div>

      {/* Inset Graph Canvas */}
      <div className="h-[460px] w-full bg-[var(--bg-inset)]">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          fitView
          fitViewOptions={{ padding: 0.16 }}
          onNodeClick={(_, node) => setSelectedPath(node.id)}
          onPaneClick={() => setSelectedPath(null)}
          nodesDraggable={true}
          nodesConnectable={false}
        >
          <Background color="var(--canvas-dot)" gap={20} size={1} />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>

      {/* Box Footer Inspector */}
      <div className="border-t border-[var(--border-default)] bg-[var(--bg-subtle)] px-4 py-2 text-xs">
        {selectedNode ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-[var(--fg-default)]">
              {selectedNode.path}
            </span>
            <div className="flex items-center gap-3 font-mono text-[var(--fg-muted)]">
              <span>fan-in: {selectedNode.inDegree}</span>
              <span>fan-out: {selectedNode.outDegree}</span>
              <span
                className="rounded-full border border-[var(--border-default)] px-2 py-0.5 text-[11px] font-medium"
                style={{
                  backgroundColor: getNodeVisuals(selectedNode).badgeBg,
                  color: getNodeVisuals(selectedNode).badgeText,
                }}
              >
                {getNodeVisuals(selectedNode).badge}
              </span>
            </div>
          </div>
        ) : (
          <p className="text-[var(--fg-muted)]">
            Click any file node to inspect its path and coupling counts, or scroll to zoom.
          </p>
        )}
      </div>
    </div>
  );
}
