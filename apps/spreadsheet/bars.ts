// スクロールバー。エクスプローラーと同じ形
import { make } from "./ui.ts";

const MIN = 24; // つまみの最小の長さ

export class Bar {
  #track = make("div", "track");
  #thumb = make("div", "thumb");
  #down: boolean;
  #to: (at: number) => void;
  #at = 0;
  #max = 0;
  #room = 0;
  #drag: { from: number; at: number } | null = null;

  constructor(el: HTMLElement, down: boolean, step: number, to: (at: number) => void) {
    this.#down = down;
    this.#to = to;
    const arrow = (icon: string, by: number): HTMLElement => {
      const node = make("div", "arrow");
      node.style.backgroundImage = `url(icons/arrow-${icon}.svg)`;
      let timer = 0;
      const stop = (): void => {
        clearInterval(timer);
        document.removeEventListener("mouseup", stop);
      };
      node.addEventListener("mousedown", () => {
        this.#to(this.#at + by);
        let wait = 6;
        timer = setInterval(() => {
          if (--wait < 0) this.#to(this.#at + by);
        }, 50);
        document.addEventListener("mouseup", stop);
      });
      return node;
    };
    this.#track.append(this.#thumb);
    el.append(arrow(down ? "up" : "left", -step), this.#track, arrow(down ? "down" : "right", step));
    el.addEventListener("mousedown", (e: MouseEvent) => e.preventDefault());
    this.#thumb.addEventListener("mousedown", (e: MouseEvent) => {
      e.stopPropagation();
      e.preventDefault();
      this.#drag = { from: down ? e.clientY : e.clientX, at: this.#at };
    });
    this.#track.addEventListener("mousedown", (e: MouseEvent) => {
      const box = this.#thumb.getBoundingClientRect();
      this.#to(this.#at + ((down ? e.clientY < box.top : e.clientX < box.left) ? -1 : 1) * this.#room);
    });
    document.addEventListener("mousemove", (e: MouseEvent) => {
      const space = this.#space();
      if (this.#drag && space > 0) this.#to(this.#drag.at + ((down ? e.clientY : e.clientX) - this.#drag.from) * this.#max / space);
    });
    document.addEventListener("mouseup", () => {
      this.#drag = null;
    });
  }

  #length = 0;
  #space(): number {
    return (this.#down ? this.#track.clientHeight : this.#track.clientWidth) - this.#length;
  }

  // at は今の位置、max はその最大、room は見えている長さ
  update(at: number, max: number, room: number): void {
    if (this.#drag) max = Math.max(max, this.#max); // 動かしている間は、つまみの大きさを変えない
    this.#at = at;
    this.#max = max;
    this.#room = room;
    const track = this.#down ? this.#track.clientHeight : this.#track.clientWidth;
    this.#length = Math.max(MIN, Math.round(track * room / (room + max)));
    this.#thumb.style.display = max > 0 && track > MIN ? "" : "none";
    this.#thumb.style[this.#down ? "height" : "width"] = `${this.#length}px`;
    this.#thumb.style[this.#down ? "top" : "left"] = `${max > 0 ? Math.round((track - this.#length) * at / max) : 0}px`;
  }
}
