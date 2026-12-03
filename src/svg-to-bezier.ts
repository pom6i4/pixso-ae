/**
 * svg-to-bezier.ts — Converts SVG path `d` strings (from Pixso vectorPaths)
 * into After Effects Shape API vertices / relative inTangents / outTangents.
 *
 * Supports all SVG commands: M/m, L/l, H/h, V/v, C/c, S/s, Q/q, T/t, A/a, Z/z.
 */

import svgPathParser from "svg-path-parser";
const { parseSVG, makeAbsolute } = svgPathParser;
import type { AEBezierPath } from "./types";

const EPS = 0.01;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Converts an SVG elliptical arc (x1, y1) -> (x2, y2) into an array of
 * cubic Bezier segments: [cp1x, cp1y, cp2x, cp2y, x, y].
 * Follows the W3C SVG 1.1 F.6.5 / F.6.6 implementation notes.
 */
function arcToCubicBeziers(
  x1: number,
  y1: number,
  rxIn: number,
  ryIn: number,
  phiDeg: number,
  largeArc: boolean,
  sweep: boolean,
  x2: number,
  y2: number
): Array<[number, number, number, number, number, number]> {
  if (Math.abs(x1 - x2) < 1e-6 && Math.abs(y1 - y2) < 1e-6) return [];
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx < 1e-6 || ry < 1e-6) {
    return [[x1, y1, x2, y2, x2, y2]];
  }

  const phi = (phiDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);

  const dx2 = (x1 - x2) / 2;
  const dy2 = (y1 - y2) / 2;
  const x1p = cosPhi * dx2 + sinPhi * dy2;
  const y1p = -sinPhi * dx2 + cosPhi * dy2;

  const rxSq = rx * rx;
  const rySq = ry * ry;
  const x1pSq = x1p * x1p;
  const y1pSq = y1p * y1p;

  const lambda = x1pSq / rxSq + y1pSq / rySq;
  if (lambda > 1) {
    const scale = Math.sqrt(lambda);
    rx *= scale;
    ry *= scale;
  }

  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const num = Math.max(0, rx2 * ry2 - rx2 * y1pSq - ry2 * x1pSq);
  const den = rx2 * y1pSq + ry2 * x1pSq;
  const factor = (largeArc === sweep ? -1 : 1) * Math.sqrt(den > 1e-12 ? num / den : 0);

  const cxp = factor * ((rx * y1p) / ry);
  const cyp = factor * (-(ry * x1p) / rx);

  const angle = (ux: number, uy: number, vx: number, vy: number): number => {
    const dot = ux * vx + uy * vy;
    const len = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    const ratio = len > 1e-12 ? Math.max(-1, Math.min(1, dot / len)) : 1;
    const sign = ux * vy - uy * vx < 0 ? -1 : 1;
    return sign * Math.acos(ratio);
  };

  const ux = (x1p - cxp) / rx;
  const uy = (y1p - cyp) / ry;
  const vx = (-x1p - cxp) / rx;
  const vy = (-y1p - cyp) / ry;

  const theta1 = angle(1, 0, ux, uy);
  let dTheta = angle(ux, uy, vx, vy);
  if (!sweep && dTheta > 0) dTheta -= Math.PI * 2;
  if (sweep && dTheta < 0) dTheta += Math.PI * 2;

  const segCount = Math.max(1, Math.ceil(Math.abs(dTheta) / (Math.PI / 2)));
  const delta = dTheta / segCount;
  const alpha = (4 / 3) * Math.tan(delta / 4);

  const mapPoint = (px: number, py: number): [number, number] => {
    const ex = rx * px + cxp;
    const ey = ry * py + cyp;
    return [
      cosPhi * ex - sinPhi * ey + (x1 + x2) / 2,
      sinPhi * ex + cosPhi * ey + (y1 + y2) / 2,
    ];
  };

  const out: Array<[number, number, number, number, number, number]> = [];
  for (let i = 0; i < segCount; i++) {
    const t1 = theta1 + i * delta;
    const t2 = t1 + delta;
    const cos1 = Math.cos(t1);
    const sin1 = Math.sin(t1);
    const cos2 = Math.cos(t2);
    const sin2 = Math.sin(t2);

    const c1 = mapPoint(cos1 - alpha * sin1, sin1 + alpha * cos1);
    const c2 = mapPoint(cos2 + alpha * sin2, sin2 - alpha * cos2);
    const p2 = i === segCount - 1 ? ([x2, y2] as [number, number]) : mapPoint(cos2, sin2);
    out.push([c1[0], c1[1], c2[0], c2[1], p2[0], p2[1]]);
  }
  return out;
}

/**
 * Parses an SVG path `d` string into one or more AEBezierPath subpaths.
 * `originX` and `originY` are subtracted from every vertex so coordinates
 * sit in layer-local space centered at (0, 0).
 */
export function svgPathToAEBeziers(
  d: string,
  originX = 0,
  originY = 0,
  windingRule?: "NONZERO" | "EVENODD"
): AEBezierPath[] {
  if (!d || !d.trim()) return [];

  let cmds: any[];
  try {
    cmds = makeAbsolute(parseSVG(d));
  } catch {
    return [];
  }

  const paths: AEBezierPath[] = [];
  let vertices: [number, number][] = [];
  let inTangents: [number, number][] = [];
  let outTangents: [number, number][] = [];
  let closed = false;

  let curX = 0;
  let curY = 0;
  let startX = 0;
  let startY = 0;
  let lastCmd = "";
  let lastCtrlX = 0;
  let lastCtrlY = 0;

  const flush = () => {
    if (vertices.length < 2) {
      vertices = [];
      inTangents = [];
      outTangents = [];
      closed = false;
      return;
    }

    // Merge duplicate closing vertex into vertex 0 (preserving its inTangent)
    if (closed && vertices.length > 2) {
      const first = vertices[0];
      const last = vertices[vertices.length - 1];
      if (Math.hypot(last[0] - first[0], last[1] - first[1]) < EPS) {
        inTangents[0] = inTangents[inTangents.length - 1];
        vertices.pop();
        inTangents.pop();
        outTangents.pop();
      }
    }

    paths.push({
      vertices: vertices.map(([x, y]) => [round2(x - originX), round2(y - originY)]),
      inTangents: inTangents.map(([x, y]) => [round2(x), round2(y)]),
      outTangents: outTangents.map(([x, y]) => [round2(x), round2(y)]),
      closed,
      windingRule,
    });

    vertices = [];
    inTangents = [];
    outTangents = [];
    closed = false;
  };

  const pushCubic = (
    c1x: number,
    c1y: number,
    c2x: number,
    c2y: number,
    x: number,
    y: number
  ) => {
    if (vertices.length === 0) {
      vertices.push([curX, curY]);
      inTangents.push([0, 0]);
      outTangents.push([0, 0]);
    }
    const lastIdx = vertices.length - 1;
    outTangents[lastIdx] = [c1x - curX, c1y - curY];
    vertices.push([x, y]);
    inTangents.push([c2x - x, c2y - y]);
    outTangents.push([0, 0]);
    curX = x;
    curY = y;
  };

  const pushLine = (x: number, y: number) => {
    if (vertices.length === 0) {
      vertices.push([curX, curY]);
      inTangents.push([0, 0]);
      outTangents.push([0, 0]);
    }
    if (Math.hypot(x - curX, y - curY) < 1e-4) return;
    vertices.push([x, y]);
    inTangents.push([0, 0]);
    outTangents.push([0, 0]);
    curX = x;
    curY = y;
  };

  for (const cmd of cmds) {
    const code = cmd.code;
    switch (code) {
      case "M":
        flush();
        curX = cmd.x;
        curY = cmd.y;
        startX = curX;
        startY = curY;
        vertices.push([curX, curY]);
        inTangents.push([0, 0]);
        outTangents.push([0, 0]);
        break;

      case "L":
        pushLine(cmd.x, cmd.y);
        break;

      case "H":
        pushLine(cmd.x, curY);
        break;

      case "V":
        pushLine(curX, cmd.y);
        break;

      case "C":
        pushCubic(cmd.x1, cmd.y1, cmd.x2, cmd.y2, cmd.x, cmd.y);
        lastCtrlX = cmd.x2;
        lastCtrlY = cmd.y2;
        break;

      case "S": {
        const c1x = lastCmd === "C" || lastCmd === "S" ? 2 * curX - lastCtrlX : curX;
        const c1y = lastCmd === "C" || lastCmd === "S" ? 2 * curY - lastCtrlY : curY;
        pushCubic(c1x, c1y, cmd.x2, cmd.y2, cmd.x, cmd.y);
        lastCtrlX = cmd.x2;
        lastCtrlY = cmd.y2;
        break;
      }

      case "Q": {
        const qx = cmd.x1;
        const qy = cmd.y1;
        const c1x = curX + (2 / 3) * (qx - curX);
        const c1y = curY + (2 / 3) * (qy - curY);
        const c2x = cmd.x + (2 / 3) * (qx - cmd.x);
        const c2y = cmd.y + (2 / 3) * (qy - cmd.y);
        pushCubic(c1x, c1y, c2x, c2y, cmd.x, cmd.y);
        lastCtrlX = qx;
        lastCtrlY = qy;
        break;
      }

      case "T": {
        const qx = lastCmd === "Q" || lastCmd === "T" ? 2 * curX - lastCtrlX : curX;
        const qy = lastCmd === "Q" || lastCmd === "T" ? 2 * curY - lastCtrlY : curY;
        const c1x = curX + (2 / 3) * (qx - curX);
        const c1y = curY + (2 / 3) * (qy - curY);
        const c2x = cmd.x + (2 / 3) * (qx - cmd.x);
        const c2y = cmd.y + (2 / 3) * (qy - cmd.y);
        pushCubic(c1x, c1y, c2x, c2y, cmd.x, cmd.y);
        lastCtrlX = qx;
        lastCtrlY = qy;
        break;
      }

      case "A": {
        const segs = arcToCubicBeziers(
          curX,
          curY,
          cmd.rx,
          cmd.ry,
          cmd.xAxisRotation || 0,
          Boolean(cmd.largeArc),
          Boolean(cmd.sweep),
          cmd.x,
          cmd.y
        );
        for (const [c1x, c1y, c2x, c2y, x, y] of segs) {
          pushCubic(c1x, c1y, c2x, c2y, x, y);
        }
        break;
      }

      case "Z":
        closed = true;
        curX = startX;
        curY = startY;
        flush();
        break;

      default:
        break;
    }
    lastCmd = code;
  }

  flush();
  return paths;
}
