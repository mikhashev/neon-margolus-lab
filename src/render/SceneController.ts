import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { MargolusEngine } from '../core/engine.ts';
import type { BlockInspection } from '../core/types.ts';
import { BOARD_WORLD_SIZE, FieldRenderer } from './FieldRenderer.ts';
import type { CameraMode, LatticeView, MarkedRegion } from './LatticeView.ts';

export type { CameraMode } from './LatticeView.ts';

/** The lattice view drawn with WebGL (three.js); throws when this browser cannot create a WebGL context. */
export class SceneController implements LatticeView {
  public readonly drawsLattice = true;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly controls: OrbitControls;
  public readonly fieldRenderer: FieldRenderer;

  private container: HTMLElement;
  private resizeObserver: ResizeObserver;
  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2();
  private cameraMode: CameraMode = 'flat';
  private gridWidth: number;
  private gridHeight: number;

  constructor(container: HTMLElement, initialWidth: number, initialHeight: number) {
    this.container = container;
    this.gridWidth = initialWidth;
    this.gridHeight = initialHeight;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x05080f, 1);
    this.renderer.domElement.style.touchAction = 'none';
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x05080f, 0.0022);

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(42, width / height, 0.5, 900);

    // Laboratory table lighting
    const ambient = new THREE.AmbientLight(0xdbeafe, 0.85);
    this.scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0x38bdf8, 1.15);
    keyLight.position.set(60, 120, 75);
    this.scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xf59e0b, 0.65);
    rimLight.position.set(-70, 55, -80);
    this.scene.add(rimLight);

    this.fieldRenderer = new FieldRenderer(initialWidth, initialHeight);
    this.scene.add(this.fieldRenderer.group);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.1;
    this.controls.screenSpacePanning = false;
    this.controls.minDistance = 12;
    this.controls.maxDistance = 320;

    this.setCameraMode('flat');
    this.updateSize();

    this.resizeObserver = new ResizeObserver(() => {
      this.updateSize();
    });
    this.resizeObserver.observe(this.container);
  }

  public get domElement(): HTMLElement {
    return this.renderer.domElement;
  }

  public syncFromEngine(engine: MargolusEngine, stepped: boolean): void {
    this.fieldRenderer.syncFromEngine(engine, stepped);
  }

  public setTrailsEnabled(enabled: boolean): void {
    this.fieldRenderer.setTrailsEnabled(enabled);
  }

  public clearTrails(): void {
    this.fieldRenderer.clearTrails();
  }

  public setShowBlockGrid(show: boolean): void {
    this.fieldRenderer.setShowBlockGrid(show);
  }

  public setSelectedBlock(block: BlockInspection | null): void {
    this.fieldRenderer.setSelectedBlock(block);
  }

  public setHoverCell(x: number | null, y: number | null): void {
    this.fieldRenderer.setHoverCell(x, y);
  }

  public setMarkedRegion(region: MarkedRegion | null): void {
    this.fieldRenderer.setMarkedRegion(region);
  }

  public setGridSize(width: number, height: number): void {
    this.gridWidth = width;
    this.gridHeight = height;
    this.fieldRenderer.resize(width, height);
  }

  public getCameraMode(): CameraMode {
    return this.cameraMode;
  }

  public setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    // The 3D view shows the lattice on the torus its wrapped edges make (Mike, team chat 106 of
    // 2026-12-11: the tilted board did not show what a 3D view leads one to expect).
    this.fieldRenderer.setSurface(mode === '3d' ? 'torus' : 'plane');
    if (mode === 'flat') {
      this.controls.enableRotate = false;
      this.controls.mouseButtons = {
        LEFT: THREE.MOUSE.PAN,
        MIDDLE: THREE.MOUSE.DOLLY,
        RIGHT: THREE.MOUSE.PAN,
      };
      this.controls.touches = {
        ONE: THREE.TOUCH.PAN,
        TWO: THREE.TOUCH.DOLLY_PAN,
      };
      this.controls.minPolarAngle = 0;
      this.controls.maxPolarAngle = 0.02;
    } else {
      this.controls.enableRotate = true;
      this.controls.mouseButtons = {
        LEFT: THREE.MOUSE.ROTATE,
        MIDDLE: THREE.MOUSE.DOLLY,
        RIGHT: THREE.MOUSE.PAN,
      };
      this.controls.touches = {
        ONE: THREE.TOUCH.ROTATE,
        TWO: THREE.TOUCH.DOLLY_PAN,
      };
      this.controls.minPolarAngle = 0.08;
      this.controls.maxPolarAngle = Math.PI * 0.85;
    }
    this.resetView();
  }

  public resetView(): void {
    this.controls.target.set(0, 0, 0);
    const aspect = Math.max(0.55, this.camera.aspect || 1);
    const fit = aspect < 1 ? Math.min(1.55, 1 / aspect) : 1;
    if (this.cameraMode === 'flat') {
      this.camera.position.set(0, 148 * fit, 0.001);
    } else {
      this.camera.position.set(0, 96 * fit, 108 * fit);
    }
    this.camera.lookAt(0, 0, 0);
    this.controls.update();
  }

  /**
   * Converts screen pointer coordinates to discrete grid coordinates (x, y).
   */
  public pickCell(clientX: number, clientY: number): { x: number; y: number } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return null;
    }
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.raycaster.intersectObject(this.fieldRenderer.pickMesh, false);
    if (hits.length === 0 || !hits[0].uv) {
      return null;
    }

    const uv = hits[0].uv;
    const x = Math.min(this.gridWidth - 1, Math.max(0, Math.floor(uv.x * this.gridWidth)));
    const y = Math.min(this.gridHeight - 1, Math.max(0, Math.floor((1 - uv.y) * this.gridHeight)));
    return { x, y };
  }

  public setOrbitEnabled(enabled: boolean): void {
    this.controls.enabled = enabled;
  }

  public renderFrame(): void {
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  public updateSize(): void {
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  public getBoardWorldSize(): number {
    return BOARD_WORLD_SIZE;
  }

  public dispose(): void {
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.fieldRenderer.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
