import {
  AmbientLight,
  BoxGeometry,
  ConeGeometry,
  DirectionalLight,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  Quaternion,
  Scene,
  Shape,
  ShapeGeometry,
  TorusGeometry,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Cubie } from './CubeModel';
import type { CubeModel } from './CubeModel';
import { FACE_COLOR, FACE_NORMAL, Face, parseMove } from './facelets';

const BODY_SIZE = 0.94;
const STICKER_SIZE = 0.82;
const STICKER_OFFSET = BODY_SIZE / 2 + 0.003;

interface Tween {
  parts: { cubie: Cubie; fromPos: Vector3; fromQuat: Quaternion }[];
  axis: Vector3;
  angle: number;
  start: number;
  duration: number;
  resolve: () => void;
  /** 演示：转过去再转回来，不改变魔方状态 */
  preview: boolean;
}

/** 用 three.js 把 CubeModel 画出来，并负责转动动画 */
export class CubeView {
  private scene = new Scene();
  private camera: PerspectiveCamera;
  private renderer: WebGLRenderer;
  private controls: OrbitControls;
  private root = new Group();
  private items: { cubie: Cubie; group: Group }[] = [];
  private tween: Tween | null = null;
  private arrow: Group | null = null;
  /** 下一步要转的那一层往外抬一点，一眼能看出该转哪一层 */
  private lift: { axis: Vector3; amount: number } | null = null;
  private resizeObserver: ResizeObserver;
  // 箭头不吃光照、也不被魔方挡住：它只是指示器，任何角度都要看得见
  private arrowMaterial = new MeshBasicMaterial({
    color: 0x0094fc,
    depthTest: false,
    transparent: true,
    opacity: 0.95,
  });

  private bodyGeometry = new BoxGeometry(BODY_SIZE, BODY_SIZE, BODY_SIZE);
  private bodyMaterial = new MeshStandardMaterial({ color: 0x15171c, roughness: 0.55 });
  private stickerGeometry = new ShapeGeometry(roundedSquare(STICKER_SIZE, 0.14), 6);
  private stickerMaterials = new Map<Face, MeshStandardMaterial>();

  constructor(
    private container: HTMLElement,
    private model: CubeModel,
  ) {
    this.camera = new PerspectiveCamera(36, 1, 0.1, 100);
    this.camera.position.set(6.1, 5.2, 7.2);

    this.renderer = new WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.domElement.classList.add('cube-canvas');
    container.appendChild(this.renderer.domElement);

    this.scene.add(new AmbientLight(0xffffff, 1.5));
    const key = new DirectionalLight(0xffffff, 1.6);
    key.position.set(6, 10, 8);
    this.scene.add(key);
    const fill = new DirectionalLight(0xffffff, 0.7);
    fill.position.set(-8, -4, -6);
    this.scene.add(fill);
    this.scene.add(this.root);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enablePan = false;
    this.controls.enableZoom = false;
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;

    this.rebuild();
    this.handleResize();
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);
    this.renderer.setAnimationLoop(() => this.tick());
  }

  /** 按当前模型重建所有小方块 */
  rebuild(): void {
    this.settle();
    this.root.clear();
    this.items = [];
    for (const cubie of this.model.cubies) {
      const group = new Group();
      group.add(new Mesh(this.bodyGeometry, this.bodyMaterial));
      for (const sticker of cubie.stickers) {
        const mesh = new Mesh(this.stickerGeometry, this.stickerMaterial(sticker.color));
        mesh.position.copy(sticker.normal).multiplyScalar(STICKER_OFFSET);
        mesh.quaternion.setFromUnitVectors(new Vector3(0, 0, 1), sticker.normal);
        group.add(mesh);
      }
      this.root.add(group);
      this.items.push({ cubie, group });
    }
    this.sync();
  }

  /** 把模型里的位置/朝向同步到画面 */
  sync(): void {
    for (const { cubie, group } of this.items) {
      group.position.copy(cubie.pos);
      this.applyLift(cubie, group.position);
      group.quaternion.copy(cubie.quat);
    }
  }

  private applyLift(cubie: Cubie, position: Vector3): void {
    const lift = this.lift;
    if (lift && cubie.pos.dot(lift.axis) > 0.5) position.addScaledVector(lift.axis, lift.amount);
  }

  /** 播放一步转动动画；duration 为 0 时直接到位 */
  animateMove(move: string, duration: number): Promise<void> {
    const result = this.model.applyMove(move);
    if (duration <= 0) {
      this.sync();
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.tween = {
        parts: result.parts,
        axis: result.axis,
        angle: result.angle,
        start: performance.now(),
        duration,
        resolve,
        preview: false,
      };
    });
  }

  /**
   * 演示一步：把这一层转过去再转回来，魔方状态不变。
   * 新手先看一遍再动手，比只看箭头更容易看明白。
   */
  previewMove(move: string, duration: number): Promise<void> {
    const parsed = parseMove(move);
    if (!parsed || duration <= 0) return Promise.resolve();
    const n = FACE_NORMAL[parsed.face];
    const axis = new Vector3(n[0], n[1], n[2]);
    let angle = (-Math.PI / 2) * parsed.turns;
    if (angle < -Math.PI) angle += Math.PI * 2;
    const parts = this.items
      .filter(({ cubie }) => cubie.pos.dot(axis) > 0.5)
      .map(({ cubie, group }) => ({
        cubie,
        fromPos: group.position.clone(),
        fromQuat: group.quaternion.clone(),
      }));
    if (parts.length === 0) return Promise.resolve();
    return new Promise((resolve) => {
      this.tween = {
        parts,
        axis,
        angle,
        start: performance.now(),
        duration,
        resolve,
        preview: true,
      };
    });
  }

  /** 立刻结束正在播放的转动动画并同步到位（等待它的代码会继续往下走） */
  settle(): void {
    if (!this.tween) return;
    const pending = this.tween;
    this.tween = null;
    this.sync();
    pending.resolve();
  }

  /**
   * 在要转的那一层外面画一个弧形箭头，指示这一层往哪个方向转；传 null 收起。
   * 方向与动画一致：顺时针转 90°、转 180°、逆时针转 90° 各对应不同的弧。
   */
  showArrow(move: string | null): void {
    if (this.arrow) {
      this.scene.remove(this.arrow);
      for (const child of this.arrow.children) {
        const mesh = child as Mesh;
        mesh.geometry?.dispose();
      }
      this.arrow = null;
    }
    if (!move) {
      this.lift = null;
      this.sync();
      return;
    }

    const parsed = parseMove(move);
    if (!parsed) return;
    const n = FACE_NORMAL[parsed.face];
    const axis = new Vector3(n[0], n[1], n[2]);
    const liftAmount = 0.34;
    this.lift = { axis: axis.clone(), amount: liftAmount };
    // 与 CubeModel.applyMove 一致：动画走最短路径
    let angle = (-Math.PI / 2) * parsed.turns;
    if (angle < -Math.PI) angle += Math.PI * 2;
    const sweep = Math.abs(angle);
    const radius = 2.25;

    const group = new Group();
    const arc = new Mesh(new TorusGeometry(radius, 0.09, 12, 48, sweep), this.arrowMaterial);
    arc.renderOrder = 10;
    group.add(arc);

    const head = new Mesh(new ConeGeometry(0.26, 0.6, 16), this.arrowMaterial);
    head.position.set(radius * Math.cos(sweep), radius * Math.sin(sweep), 0);
    head.quaternion.setFromUnitVectors(
      new Vector3(0, 1, 0),
      new Vector3(-Math.sin(sweep), Math.cos(sweep), 0),
    );
    head.renderOrder = 10;
    group.add(head);

    // 圆环在局部 XY 平面里绕 +Z 逆时针展开；顺时针转时把局部 Z 对到 -axis
    group.quaternion.setFromUnitVectors(
      new Vector3(0, 0, 1),
      angle >= 0 ? axis : axis.clone().negate(),
    );
    group.position.copy(axis).multiplyScalar(1 + liftAmount);
    this.scene.add(group);
    this.arrow = group;
    this.sync();
  }

  /** 恢复默认视角 */
  resetView(): void {
    this.camera.position.set(6.1, 5.2, 7.2);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }

  dispose(): void {
    this.renderer.setAnimationLoop(null);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.renderer.dispose();
  }

  private stickerMaterial(face: Face): MeshStandardMaterial {
    let material = this.stickerMaterials.get(face);
    if (!material) {
      material = new MeshStandardMaterial({
        color: FACE_COLOR[face],
        roughness: 0.35,
        metalness: 0.0,
        // 稍微自发光，保证侧面被阴影压暗时颜色仍然和色板一致
        emissive: FACE_COLOR[face],
        emissiveIntensity: 0.28,
      });
      this.stickerMaterials.set(face, material);
    }
    return material;
  }

  private handleResize(): void {
    const width = this.container.clientWidth || 1;
    const height = this.container.clientHeight || 1;
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    // 竖屏窄屏时把镜头拉远一点，避免魔方被裁掉
    this.camera.fov = width / height < 0.9 ? 48 : 36;
    this.camera.updateProjectionMatrix();
  }

  private tick(): void {
    const tween = this.tween;
    if (tween) {
      const t = Math.min(1, (performance.now() - tween.start) / tween.duration);
      // 演示是来回一趟（0 -> 1 -> 0），正常转动是单调到位
      const eased = tween.preview
        ? Math.sin(Math.PI * t)
        : t < 0.5
          ? 4 * t * t * t
          : 1 - Math.pow(-2 * t + 2, 3) / 2;
      const step = new Quaternion().setFromAxisAngle(tween.axis, tween.angle * eased);
      for (const part of tween.parts) {
        const item = this.items.find((i) => i.cubie === part.cubie);
        if (!item) continue;
        item.group.position.copy(part.fromPos).applyQuaternion(step);
        this.applyLift(part.cubie, item.group.position);
        item.group.quaternion.copy(step).multiply(part.fromQuat);
      }
      if (t >= 1) {
        this.tween = null;
        this.sync();
        tween.resolve();
      }
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}

function roundedSquare(size: number, radius: number): Shape {
  const s = size / 2;
  const shape = new Shape();
  shape.moveTo(-s + radius, -s);
  shape.lineTo(s - radius, -s);
  shape.quadraticCurveTo(s, -s, s, -s + radius);
  shape.lineTo(s, s - radius);
  shape.quadraticCurveTo(s, s, s - radius, s);
  shape.lineTo(-s + radius, s);
  shape.quadraticCurveTo(-s, s, -s, s - radius);
  shape.lineTo(-s, -s + radius);
  shape.quadraticCurveTo(-s, -s, -s + radius, -s);
  return shape;
}
