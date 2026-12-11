import * as THREE from 'three';
import type { MargolusEngine } from '../core/engine.ts';
import type { BlockInspection, Phase } from '../core/types.ts';

const VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormal;
  void main() {
    vUv = uv;
    vNormal = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  varying vec2 vUv;
  varying vec3 vNormal;

  uniform sampler2D uStateTex;
  uniform float uShade;
  uniform float uHasRegion;
  uniform vec4 uRegion;
  uniform vec2 uSize;
  uniform float uPhase;
  uniform float uShowBlockGrid;
  uniform float uTrailsEnabled;
  uniform float uHasSelection;
  uniform vec2 uSelOrigin;
  uniform vec2 uHoverCell;
  uniform float uHasHover;

  void main() {
    vec2 cellCoord = vec2(
      clamp(floor(vUv.x * uSize.x), 0.0, uSize.x - 1.0),
      clamp(floor((1.0 - vUv.y) * uSize.y), 0.0, uSize.y - 1.0)
    );

    vec2 sampleUv = (cellCoord + 0.5) / uSize;
    vec4 tex = texture2D(uStateTex, sampleUv);
    float alive = step(0.5, tex.r);
    float trail = tex.g * uTrailsEnabled;

    vec2 cellLocal = vec2(
      fract(vUv.x * uSize.x),
      fract((1.0 - vUv.y) * uSize.y)
    );

    // Screen-space pixel density per cell for adaptive grid anti-aliasing
    vec2 pxPerCell = 1.0 / max(fwidth(vUv * uSize), vec2(0.0001));
    float detailFade = smoothstep(2.0, 7.0, min(pxPerCell.x, pxPerCell.y));

    // Base dark laboratory cell background
    vec3 deadBg = vec3(0.032, 0.052, 0.092);
    vec3 trailColor = mix(vec3(0.32, 0.14, 0.02), vec3(0.96, 0.62, 0.07), clamp(trail * 1.15, 0.0, 1.0));
    vec3 baseColor = mix(deadBg, trailColor, clamp(trail * 0.72, 0.0, 0.72));

    // Inner gap between cells when zoomed in sufficiently
    float edgeDist = min(min(cellLocal.x, 1.0 - cellLocal.x), min(cellLocal.y, 1.0 - cellLocal.y));
    float innerMask = mix(1.0, smoothstep(0.04, 0.14, edgeDist), detailFade);

    // Live binary cell (1): bright cyan neon with subtle core glow
    vec2 centerDelta = abs(cellLocal - 0.5);
    float coreGlow = 1.0 - smoothstep(0.0, 0.62, length(centerDelta));
    vec3 liveOuter = vec3(0.08, 0.74, 0.91);
    vec3 liveInner = vec3(0.78, 0.96, 1.0);
    vec3 liveColor = mix(liveOuter, liveInner, coreGlow * 0.55 * detailFade);
    liveColor = mix(deadBg * 1.35, liveColor, mix(1.0, innerMask, 0.55));

    vec3 color = mix(baseColor, liveColor, alive);

    // Subtle micro-grid at close zoom
    float microGrid = (1.0 - smoothstep(0.0, 0.06, edgeDist)) * detailFade * 0.25;
    color = mix(color, vec3(0.11, 0.18, 0.28), microGrid * (1.0 - alive));

    // Margolus 2x2 block grid overlay shifted by active phase (0 or 1)
    if (uShowBlockGrid > 0.5) {
      vec2 shifted = mod(cellCoord - vec2(uPhase) + uSize, 2.0);
      float onLeft = (1.0 - step(0.5, shifted.x)) * (1.0 - smoothstep(0.0, 0.11, cellLocal.x));
      float onTop = (1.0 - step(0.5, shifted.y)) * (1.0 - smoothstep(0.0, 0.11, cellLocal.y));
      float gridAlpha = max(onLeft, onTop) * mix(0.28, 0.72, detailFade);

      vec3 gridColor = uPhase < 0.5
        ? vec3(0.96, 0.64, 0.12)  // Phase 0: amber
        : vec3(0.18, 0.84, 0.94); // Phase 1: cyan
      color = mix(color, gridColor, gridAlpha);
    }

    // Highlight selected 2x2 block (including torus edge-wrapping blocks)
    if (uHasSelection > 0.5) {
      float bx1 = mod(uSelOrigin.x + 1.0, uSize.x);
      float by1 = mod(uSelOrigin.y + 1.0, uSize.y);
      bool inX = abs(cellCoord.x - uSelOrigin.x) < 0.25 || abs(cellCoord.x - bx1) < 0.25;
      bool inY = abs(cellCoord.y - uSelOrigin.y) < 0.25 || abs(cellCoord.y - by1) < 0.25;
      if (inX && inY) {
        vec3 selTint = vec3(0.98, 0.68, 0.15);
        color = mix(color, selTint, alive > 0.5 ? 0.34 : 0.26);
        float border = 1.0 - smoothstep(0.06, 0.15, edgeDist);
        color = mix(color, vec3(1.0, 0.82, 0.32), border * 0.55);
      }
    }

    // A region of cells marked by the view (the excitation's 16x16 region while a sound plays)
    if (uHasRegion > 0.5) {
      bool inRegion = cellCoord.x >= uRegion.x && cellCoord.x < uRegion.x + uRegion.z
        && cellCoord.y >= uRegion.y && cellCoord.y < uRegion.y + uRegion.w;
      if (inRegion) {
        color = mix(color, vec3(1.0, 0.82, 0.25), alive > 0.5 ? 0.35 : 0.14);
        bool edgeX = cellCoord.x < uRegion.x + 0.5 || cellCoord.x > uRegion.x + uRegion.z - 1.5;
        bool edgeY = cellCoord.y < uRegion.y + 0.5 || cellCoord.y > uRegion.y + uRegion.w - 1.5;
        if (edgeX || edgeY) color = mix(color, vec3(1.0, 0.82, 0.25), 0.35);
      }
    }

    // Hover highlight for cell under cursor
    if (uHasHover > 0.5) {
      if (abs(cellCoord.x - uHoverCell.x) < 0.25 && abs(cellCoord.y - uHoverCell.y) < 0.25) {
        float hoverEdge = 1.0 - smoothstep(0.05, 0.16, edgeDist);
        color = mix(color, vec3(0.95, 0.98, 1.0), 0.16 + hoverEdge * 0.45);
      }
    }

    // The torus surface is lit so its shape reads; the colours of the cells stay those of the flat view.
    if (uShade > 0.5) {
      vec3 n = normalize(vNormal);
      float key = max(dot(n, normalize(vec3(0.35, 0.8, 0.5))), 0.0);
      color *= 0.45 + 0.75 * key;
    }

    gl_FragColor = vec4(color, 1.0);
  }
`;

export const BOARD_WORLD_SIZE = 100;

/** The two surfaces the lattice is drawn on: the flat board, or the torus its wrapped edges make. */
export type FieldSurface = 'plane' | 'torus';

// Ring and tube radii of the torus in world units, in the ratio of scripts/torus-tone-video.ts (0.42).
const TORUS_RING_RADIUS = 36;
const TORUS_TUBE_RADIUS = 15;

export class FieldRenderer {
  public readonly group = new THREE.Group();
  public readonly fieldMesh: THREE.Mesh;
  /** The lattice on a torus: x runs around the ring, y around the tube, so both wrapped edges close. */
  public readonly torusMesh: THREE.Mesh;

  private surface: FieldSurface = 'plane';
  private readonly flatOnly: THREE.Object3D[] = [];
  private spaceGrid!: THREE.GridHelper;
  private torusMaterial: THREE.ShaderMaterial;

  private width: number;
  private height: number;
  private texData: Uint8Array;
  private trailBuffer: Float32Array;
  private texture: THREE.DataTexture;
  private material: THREE.ShaderMaterial;
  private trailsEnabled = true;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.texData = new Uint8Array(width * height * 4);
    this.trailBuffer = new Float32Array(width * height);
    this.texture = this.createDataTexture(width, height, this.texData);

    this.material = new THREE.ShaderMaterial({
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      uniforms: {
        uStateTex: { value: this.texture },
        uSize: { value: new THREE.Vector2(width, height) },
        uPhase: { value: 0 },
        uShowBlockGrid: { value: 0 },
        uTrailsEnabled: { value: 1 },
        uHasSelection: { value: 0 },
        uSelOrigin: { value: new THREE.Vector2(0, 0) },
        uHoverCell: { value: new THREE.Vector2(-1, -1) },
        uHasHover: { value: 0 },
        uShade: { value: 0 },
        uHasRegion: { value: 0 },
        uRegion: { value: new THREE.Vector4(0, 0, 0, 0) },
      },
    });
    // The same uniform objects, so the state texture, phase, grid, selection and hover follow on both surfaces.
    this.torusMaterial = new THREE.ShaderMaterial({
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      uniforms: { ...this.material.uniforms, uShade: { value: 1 } },
    });

    const planeGeo = new THREE.PlaneGeometry(BOARD_WORLD_SIZE, BOARD_WORLD_SIZE);
    planeGeo.rotateX(-Math.PI / 2);
    this.fieldMesh = new THREE.Mesh(planeGeo, this.material);
    this.fieldMesh.position.y = 0.02;
    this.group.add(this.fieldMesh);
    this.flatOnly.push(this.fieldMesh);

    const torusGeo = new THREE.TorusGeometry(TORUS_RING_RADIUS, TORUS_TUBE_RADIUS, 96, 256);
    torusGeo.rotateX(-Math.PI / 2);
    this.torusMesh = new THREE.Mesh(torusGeo, this.torusMaterial);
    this.torusMesh.visible = false;
    this.group.add(this.torusMesh);

    this.buildLabTableFrame();
  }

  public getSurface(): FieldSurface {
    return this.surface;
  }

  /** Shows the lattice on the flat board or on the torus; the cells, phase and engine are untouched. */
  public setSurface(surface: FieldSurface): void {
    this.surface = surface;
    const torus = surface === 'torus';
    this.torusMesh.visible = torus;
    for (const o of this.flatOnly) o.visible = !torus;
    this.spaceGrid.position.y = torus ? -TORUS_TUBE_RADIUS - 4 : -2.2;
  }

  /** The mesh a pointer picks cells on: the visible surface. */
  public get pickMesh(): THREE.Mesh {
    return this.surface === 'torus' ? this.torusMesh : this.fieldMesh;
  }

  private createDataTexture(width: number, height: number, data: Uint8Array): THREE.DataTexture {
    const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.flipY = false;
    tex.colorSpace = THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  private buildLabTableFrame(): void {
    // Laboratory table slab underneath the field for 3D depth
    const slabGeo = new THREE.BoxGeometry(BOARD_WORLD_SIZE + 3.2, 1.8, BOARD_WORLD_SIZE + 3.2);
    const slabMat = new THREE.MeshStandardMaterial({
      color: 0x0b1220,
      roughness: 0.72,
      metalness: 0.38,
    });
    const slab = new THREE.Mesh(slabGeo, slabMat);
    slab.position.y = -0.92;
    this.group.add(slab);
    this.flatOnly.push(slab);

    // Subtle neon torus axis rails (amber and cyan accents)
    const half = BOARD_WORLD_SIZE / 2 + 0.5;
    const edgeThick = 0.24;
    const edgeH = 0.12;

    const cyanMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee });
    const amberMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });

    const topStrip = new THREE.Mesh(
      new THREE.BoxGeometry(BOARD_WORLD_SIZE + 1.2, edgeH, edgeThick),
      cyanMat,
    );
    topStrip.position.set(0, 0.02, -half);
    this.group.add(topStrip);
    this.flatOnly.push(topStrip);

    const bottomStrip = new THREE.Mesh(
      new THREE.BoxGeometry(BOARD_WORLD_SIZE + 1.2, edgeH, edgeThick),
      cyanMat,
    );
    bottomStrip.position.set(0, 0.02, half);
    this.group.add(bottomStrip);
    this.flatOnly.push(bottomStrip);

    const leftStrip = new THREE.Mesh(
      new THREE.BoxGeometry(edgeThick, edgeH, BOARD_WORLD_SIZE + 1.2),
      amberMat,
    );
    leftStrip.position.set(-half, 0.02, 0);
    this.group.add(leftStrip);
    this.flatOnly.push(leftStrip);

    const rightStrip = new THREE.Mesh(
      new THREE.BoxGeometry(edgeThick, edgeH, BOARD_WORLD_SIZE + 1.2),
      amberMat,
    );
    rightStrip.position.set(half, 0.02, 0);
    this.group.add(rightStrip);
    this.flatOnly.push(rightStrip);

    // Outer spatial reference grid (purely decorative stage framing)
    this.spaceGrid = new THREE.GridHelper(260, 26, 0x162238, 0x0d1524);
    this.spaceGrid.position.y = -2.2;
    this.group.add(this.spaceGrid);
  }

  public resize(width: number, height: number): void {
    if (this.width === width && this.height === height) {
      return;
    }
    this.width = width;
    this.height = height;
    this.texData = new Uint8Array(width * height * 4);
    this.trailBuffer = new Float32Array(width * height);
    this.texture.dispose();
    this.texture = this.createDataTexture(width, height, this.texData);
    this.material.uniforms.uStateTex.value = this.texture;
    this.material.uniforms.uSize.value.set(width, height);
    this.clearSelection();
  }

  public setShowBlockGrid(show: boolean): void {
    this.material.uniforms.uShowBlockGrid.value = show ? 1 : 0;
  }

  public setTrailsEnabled(enabled: boolean): void {
    this.trailsEnabled = enabled;
    this.material.uniforms.uTrailsEnabled.value = enabled ? 1 : 0;
    if (!enabled) {
      this.clearTrails();
    }
  }

  public clearTrails(): void {
    this.trailBuffer.fill(0);
    const len = this.width * this.height;
    for (let i = 0; i < len; i += 1) {
      this.texData[i * 4 + 1] = 0;
    }
    this.texture.needsUpdate = true;
  }

  public setSelectedBlock(block: BlockInspection | null): void {
    if (!block) {
      this.clearSelection();
      return;
    }
    this.material.uniforms.uHasSelection.value = 1;
    this.material.uniforms.uSelOrigin.value.set(block.blockX, block.blockY);
  }

  /** Marks a region of cells, or none; display only (AGENTS.md section 2). */
  public setMarkedRegion(region: { x: number; y: number; width: number; height: number } | null): void {
    this.material.uniforms.uHasRegion.value = region ? 1 : 0;
    if (region) this.material.uniforms.uRegion.value.set(region.x, region.y, region.width, region.height);
  }

  public clearSelection(): void {
    this.material.uniforms.uHasSelection.value = 0;
  }

  public setHoverCell(x: number | null, y: number | null): void {
    if (x === null || y === null) {
      this.material.uniforms.uHasHover.value = 0;
      return;
    }
    this.material.uniforms.uHasHover.value = 1;
    this.material.uniforms.uHoverCell.value.set(x, y);
  }

  /**
   * Synchronizes the GPU DataTexture from the pure core state.
   * Visual trails update only on actual simulation steps and only when enabled.
   */
  public syncFromEngine(engine: MargolusEngine, stepped: boolean): void {
    if (engine.width !== this.width || engine.height !== this.height) {
      this.resize(engine.width, engine.height);
    }

    const cells = engine.cells;
    const texData = this.texData;
    const trails = this.trailBuffer;
    const len = cells.length;
    const decay = stepped ? 0.9 : 1.0;
    const useTrails = this.trailsEnabled;

    if (useTrails) {
      for (let i = 0; i < len; i += 1) {
        const alive = cells[i];
        let t = trails[i] * decay;
        if (alive === 1) {
          t = 1.0;
        } else if (t < 0.015) {
          t = 0;
        }
        trails[i] = t;
        const p = i << 2;
        texData[p] = alive ? 255 : 0;
        texData[p + 1] = Math.round(t * 255);
        texData[p + 3] = 255;
      }
    } else {
      for (let i = 0; i < len; i += 1) {
        const p = i << 2;
        texData[p] = cells[i] ? 255 : 0;
        texData[p + 1] = 0;
        texData[p + 3] = 255;
      }
    }

    this.material.uniforms.uPhase.value = engine.nextPhase;
    this.texture.needsUpdate = true;
  }

  public getPhase(): Phase {
    return this.material.uniforms.uPhase.value as Phase;
  }

  public dispose(): void {
    this.texture.dispose();
    this.material.dispose();
    this.torusMaterial.dispose();
    this.fieldMesh.geometry.dispose();
    this.torusMesh.geometry.dispose();
  }
}
