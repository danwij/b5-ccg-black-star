/** A touch remains a tap until it moves 8 CSS pixels. Multi-touch cancels it. */
export class TouchGesture {
  private pointers = new Set<number>();
  private start: { id: number; x: number; y: number; lastX: number; lastY: number; moved: boolean } | null = null;

  down(id: number, x: number, y: number): boolean {
    this.pointers.add(id);
    if (this.pointers.size !== 1) { this.start = null; return false; }
    this.start = { id, x, y, lastX: x, lastY: y, moved: false };
    return true;
  }

  move(id: number, x: number, y: number): number { return this.pan(id,x,y).y; }

  pan(id: number, x: number, y: number): {x:number;y:number} {
    const start = this.start;
    if (!start || start.id !== id) return {x:0,y:0};
    if (!start.moved && Math.hypot(x-start.x,y-start.y)<=8) return {x:0,y:0};
    start.moved = true;
    const delta = {x:start.lastX-x,y:start.lastY-y};
    start.lastX=x; start.lastY=y; return delta;
  }

  up(id: number, x: number, y: number): boolean {
    this.move(id, x, y);
    const tap = this.start?.id === id && !this.start.moved;
    this.pointers.delete(id);
    if (this.start?.id === id) this.start = null;
    return tap;
  }

  cancel(id: number): void {
    this.pointers.delete(id);
    this.start = null;
  }

  reset(): void { this.pointers.clear(); this.start = null; }
}
