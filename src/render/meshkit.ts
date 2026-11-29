import * as THREE from 'three';

type V3 = [number, number, number];

/**
 * Tiny helper for hand-building flat-shaded low-poly models out of boxes, roofs and
 * cylinders with per-face colours. Everything ends up in one BufferGeometry.
 */
export class MeshBuilder {
  private pos: number[] = [];
  private col: number[] = [];
  private m = new THREE.Matrix4();
  private v = new THREE.Vector3();
  private c = new THREE.Color();

  /** Subsequent primitives are placed with this offset and rotation about Y. */
  at(x = 0, y = 0, z = 0, rotY = 0): this {
    this.m.makeRotationY(rotY).setPosition(x, y, z);
    return this;
  }

  private push(p: V3, color: number) {
    this.v.set(p[0], p[1], p[2]).applyMatrix4(this.m);
    this.pos.push(this.v.x, this.v.y, this.v.z);
    this.c.setHex(color);
    this.col.push(this.c.r, this.c.g, this.c.b);
  }

  tri(a: V3, b: V3, c: V3, color: number, colorC = color): this {
    this.push(a, color);
    this.push(b, color);
    this.push(c, colorC);
    return this;
  }

  /** Counter-clockwise quad as seen from outside. */
  quad(a: V3, b: V3, c: V3, d: V3, color: number): this {
    return this.tri(a, b, c, color).tri(a, c, d, color);
  }

  /** Axis-aligned box centred on (cx, cz), sitting on y0. `top` recolours the lid (snow). */
  box(cx: number, y0: number, cz: number, sx: number, sy: number, sz: number, color: number, top = color): this {
    const x0 = cx - sx / 2, x1 = cx + sx / 2, y1 = y0 + sy, z0 = cz - sz / 2, z1 = cz + sz / 2;
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], color); // front (+z)
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], color); // back
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], color); // right
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], color); // left
    this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], top); // top
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], color); // bottom
    return this;
  }

  /** Gabled roof: ridge runs along Z. Sits on y0, `h` tall. Gable ends use endColor. */
  gable(cx: number, y0: number, cz: number, sx: number, h: number, sz: number, color: number, endColor = color): this {
    const x0 = cx - sx / 2, x1 = cx + sx / 2, z0 = cz - sz / 2, z1 = cz + sz / 2, y1 = y0 + h;
    this.quad([x0, y0, z1], [cx, y1, z1], [cx, y1, z0], [x0, y0, z0], color); // left slope
    this.quad([x1, y0, z0], [cx, y1, z0], [cx, y1, z1], [x1, y0, z1], color); // right slope
    this.tri([x0, y0, z1], [x1, y0, z1], [cx, y1, z1], endColor);
    this.tri([x1, y0, z0], [x0, y0, z0], [cx, y1, z0], endColor);
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], endColor);
    return this;
  }

  /** Upright cylinder or cone (rTop = 0). Optional different colour at the top ring. */
  cyl(cx: number, y0: number, cz: number, r: number, h: number, sides: number, color: number, rTop = r, topColor = color, caps = true): this {
    const y1 = y0 + h;
    for (let i = 0; i < sides; i++) {
      const a0 = (i / sides) * Math.PI * 2, a1 = ((i + 1) / sides) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const b0: V3 = [cx + c0 * r, y0, cz + s0 * r], b1: V3 = [cx + c1 * r, y0, cz + s1 * r];
      const t0: V3 = [cx + c0 * rTop, y1, cz + s0 * rTop], t1: V3 = [cx + c1 * rTop, y1, cz + s1 * rTop];
      if (rTop > 0) {
        this.push(b1, color); this.push(b0, color); this.push(t0, topColor);
        this.push(b1, color); this.push(t0, topColor); this.push(t1, topColor);
        if (caps) this.tri([cx, y1, cz], t1, t0, topColor);
      } else {
        this.push(b1, color); this.push(b0, color); this.push([cx, y1, cz], topColor);
      }
      if (caps) this.tri([cx, y0, cz], b0, b1, color);
    }
    return this;
  }

  /** Flat disc/wheel lying horizontally. */
  disc(cx: number, y: number, cz: number, r: number, thick: number, sides: number, color: number): this {
    return this.cyl(cx, y - thick / 2, cz, r, thick, sides, color);
  }

  /** A beam between two arbitrary points (used for cables, rods and rails). */
  beam(a: V3, b: V3, thick: number, color: number): this {
    const dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const len = dir.length();
    if (len < 1e-4) return this;
    dir.normalize();
    const up = Math.abs(dir.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const side = new THREE.Vector3().crossVectors(dir, up).normalize().multiplyScalar(thick / 2);
    const top = new THREE.Vector3().crossVectors(side, dir).normalize().multiplyScalar(thick / 2);
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b);
    const corner = (p: THREE.Vector3, sx: number, sy: number): V3 => [p.x + side.x * sx + top.x * sy, p.y + side.y * sx + top.y * sy, p.z + side.z * sx + top.z * sy];
    const quads: [number, number, number, number][] = [[-1, -1, 1, -1], [1, -1, 1, 1], [1, 1, -1, 1], [-1, 1, -1, -1]];
    for (const [x0, y0, x1, y1] of quads) {
      this.quad(corner(A, x0, y0), corner(A, x1, y1), corner(B, x1, y1), corner(B, x0, y0), color);
    }
    return this;
  }

  get empty(): boolean { return this.pos.length === 0; }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeVertexNormals();
    return g;
  }
}
