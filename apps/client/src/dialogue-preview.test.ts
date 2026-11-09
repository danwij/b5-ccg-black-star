import { expect, it, vi } from "vitest";
import { Container } from "pixi.js";
import type { PublicCard, SeatObservation } from "@b5/rules-api";
import { TableScreen } from "./table-screen";
import * as cardView from "./card-view";

it("drops a late dialogue preview when the pointer has already left the name", async () => {
  let finish!: (face: Container) => void;
  const render=vi.spyOn(cardView,"composeCard").mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
  const onAction=vi.fn(),screen=new TableScreen({onLeave(){},onAction,onInspect(){}});
  const source={viewRef:"source",name:"Source",ownerSeat:"you",controllerSeat:"you",zone:"discard",hidden:false,
    marks:{},rotated:false,neutralized:false,normalDamage:0,severeDamage:0} as PublicCard;
  const observation={cards:[],hand:[],factions:[],pending:{decision:{sourceCard:source}}} as unknown as SeatObservation;
  try {
    const pending=Reflect.get(screen,"previewPromptCard").call(screen,"source",observation,1280,800,[]);
    Reflect.get(screen,"clearPromptPreview").call(screen);
    const stale=new Container();finish(stale);await pending;
    expect(stale.destroyed).toBe(true);
    expect(Reflect.get(screen,"dialoguePreview").children).toHaveLength(0);
    render.mockResolvedValue(new Container());
    await Reflect.get(screen,"previewPromptCard").call(screen,"source",observation,1280,800,[]);
    expect(Reflect.get(screen,"dialoguePreview").children).toHaveLength(1);
    source.hidden=true; render.mockClear();
    await Reflect.get(screen,"previewPromptCard").call(screen,"source",observation,1280,800,[]);
    expect(render).not.toHaveBeenCalled();
    expect(Reflect.get(screen,"dialoguePreview").children).toHaveLength(0);
    expect(onAction).not.toHaveBeenCalled();
  } finally { render.mockRestore();screen.dispose(); }
});
