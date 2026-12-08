import { FACE_COLOR, FACE_COLOR_NAME, FACES, Face, faceletIndex } from './cube/facelets';

const FACE_LABEL: Record<Face, string> = {
  U: '上',
  R: '右',
  F: '前',
  D: '下',
  L: '左',
  B: '后',
};

/** 展开图填色器：点色板选颜色，再点格子填色 */
export class NetPainter {
  private cells: HTMLButtonElement[] = [];
  private values: Face[] = [];
  private meta: { face: Face; position: number }[] = [];
  private selected: Face = 'U';
  private paletteButtons = new Map<Face, HTMLButtonElement>();

  constructor(
    netEl: HTMLElement,
    paletteEl: HTMLElement,
    private onChange: (facelets: string) => void,
  ) {
    this.buildPalette(paletteEl);
    this.buildNet(netEl);
  }

  getFacelets(): string {
    return this.values.join('');
  }

  setFacelets(facelets: string): void {
    this.values = facelets.split('') as Face[];
    for (let i = 0; i < this.cells.length; i++) {
      this.paint(i);
    }
  }

  private buildPalette(el: HTMLElement): void {
    for (const face of FACES) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'swatch';
      button.dataset.face = face;
      button.setAttribute('aria-pressed', 'false');
      button.innerHTML = `<span class="dot" style="background:${FACE_COLOR[face]}"></span>${FACE_COLOR_NAME[face]}色`;
      button.addEventListener('click', () => this.select(face));
      el.appendChild(button);
      this.paletteButtons.set(face, button);
    }
    this.select('U');
  }

  private select(face: Face): void {
    this.selected = face;
    for (const [key, button] of this.paletteButtons) {
      const active = key === face;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    }
  }

  private buildNet(el: HTMLElement): void {
    this.cells = new Array<HTMLButtonElement>(54);
    this.meta = new Array(54);
    for (const face of FACES) {
      const wrap = document.createElement('div');
      wrap.className = 'face';
      wrap.dataset.face = face;

      const label = document.createElement('span');
      label.className = 'face-label';
      label.textContent = `${FACE_LABEL[face]}（${FACE_COLOR_NAME[face]}）`;
      wrap.appendChild(label);

      const grid = document.createElement('div');
      grid.className = 'face-grid';
      for (let i = 0; i < 9; i++) {
        const index = faceletIndex(face, i);
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = i === 4 ? 'cell center' : 'cell';
        cell.dataset.index = String(index);
        if (i === 4) cell.title = '中心块决定了这个面的颜色，不能改';
        cell.addEventListener('click', () => this.onCellClick(index));
        grid.appendChild(cell);
        this.cells[index] = cell;
        this.meta[index] = { face, position: i + 1 };
      }
      wrap.appendChild(grid);
      el.appendChild(wrap);
    }
  }

  private onCellClick(index: number): void {
    if (index % 9 === 4) return; // 中心块固定
    this.values[index] = this.selected;
    this.paint(index);
    this.onChange(this.getFacelets());
  }

  private paint(index: number): void {
    const cell = this.cells[index];
    const face = this.values[index];
    const meta = this.meta[index];
    if (!cell || !face || !meta) return;
    cell.style.background = FACE_COLOR[face];
    cell.dataset.color = face;
    const fixed = meta.position === 5 ? '（中心块，不可修改）' : '';
    cell.setAttribute(
      'aria-label',
      `${FACE_LABEL[meta.face]}面第 ${meta.position} 格：${FACE_COLOR_NAME[face]}色${fixed}`,
    );
  }
}
