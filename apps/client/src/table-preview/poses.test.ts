import { describe, expect, it } from "vitest";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import {
  CAMERA_ALPHA,
  CARD_HEIGHT,
  CARD_THICKNESS,
  CARD_WIDTH,
  DRAW_MS,
  INSPECT_MS,
  PLAY_MS,
  cameraBeta,
  deckPosition,
  distance,
  fieldPosition,
  frameCamera,
  handPosition,
  handFocusPose,
  handDragPose,
  hoverPose,
  inspectPose,
  layoutPose,
  motionDuration,
  projectNdc,
  sampleCardMotion,
  sampleHoverMotion,
  PREVIEW_HEIGHT_NDC,
  tableDivider,
  tableSlotPosition,
  type FieldCard,
} from "./poses";

describe("table preview poses", () => {
  it("projects dragged cards under the pointer using Babylon's left-handed camera", () => {
    for (const preset of ["low", "medium", "high"] as const) {
      for (const aspect of [16 / 9, 4 / 3, 9 / 16]) {
        const camera = frameCamera(preset, aspect, 0.18);
        const view = Matrix.LookAtLH(
          new Vector3(camera.position.x, camera.position.y, camera.position.z),
          new Vector3(camera.target.x, camera.target.y, camera.target.z),
          Vector3.Up(),
        );
        const projection = Matrix.PerspectiveFovLH(0.8, aspect, 0.05, 200);
        const transform = view.multiply(projection);
        const base = layoutPose({ zone: "hand", order: 2, handCount: 5, deckCount: 16, camera });
        for (const [x, y] of [[-0.7, -0.6], [0, 0], [0.7, 0.5]] as const) {
          const pose = handDragPose(x, y, base, camera);
          const actual = Vector3.TransformCoordinates(new Vector3(pose.position.x, pose.position.y, pose.position.z), transform);
          expect(actual.x).toBeCloseTo(x);
          expect(actual.y).toBeCloseTo(y);
          const projected = projectNdc(pose.position, camera);
          expect(projected.x).toBeCloseTo(actual.x);
          expect(projected.y).toBeCloseTo(actual.y);
        }
      }
    }
  });

  it("keeps a full hand clear of your deck by moving it aside, and leaves a small hand centred", () => {
    for (const aspect of [16 / 10, 16 / 9, 4 / 3]) {
      const camera = frameCamera("medium", aspect);
      const x = (order: number, handCount: number) => projectNdc(layoutPose({ zone: "hand", order, handCount, deckCount: 16, camera }).position, camera).x;
      const deck = layoutPose({ zone: "deck", order: 0, handCount: 12, deckCount: 16, camera }).position;
      const deckEdge = projectNdc({ x: deck.x + CARD_WIDTH / 2, y: 0, z: deck.z + CARD_HEIGHT / 2 }, camera).x;
      const half = Math.min(0.22, 0.32 / aspect) / 2;
      expect(x(11, 12) + half).toBeLessThan(deckEdge);
      expect(x(0, 12) - half).toBeGreaterThan(-1);
      expect(x(1, 12) - x(0, 12)).toBeGreaterThan(0.05); // still fanned, not stacked
      expect((x(0, 3) + x(2, 3)) / 2).toBeCloseTo(projectNdc({ x: 0, y: 0, z: 0 }, camera).x, 5);
    }
  });

  it("spaces the hand on X and keeps table slots in a stable grid", () => {
    const camera = frameCamera("medium", 16 / 9);
    const left = projectNdc(handPosition(0, 5), camera);
    const middle = projectNdc(handPosition(2, 5), camera);
    const right = projectNdc(handPosition(4, 5), camera);
    expect(left.x).toBeLessThan(right.x);
    expect(middle.y).toBeGreaterThan(left.y);
    expect(middle.y).toBeGreaterThan(right.y);
    expect(left.y).toBeLessThan(-0.55);
    expect(right.y).toBeLessThan(-0.55);
    const slot0 = tableSlotPosition(0);
    const slot1 = tableSlotPosition(1);
    const slot4 = tableSlotPosition(4);
    expect(slot0.x).toBeLessThan(slot1.x);
    expect(slot0.z).toBeCloseTo(slot1.z);
    expect(slot0.z).toBeGreaterThan(slot4.z);
    expect(tableSlotPosition(3)).toEqual(layoutPose({ zone: "table", order: 3, handCount: 5, deckCount: 16 }).position);
  });

  it("groups supporting cards by type and uses spare room before overlapping", () => {
    const cards: FieldCard[] = [
      { instanceId: "zeta", name: "Zeta Wing", primaryType: "Fleet", ambassador: false },
      { instanceId: "alpha", name: "Alpha Wing", primaryType: "Fleet", ambassador: false },
      { instanceId: "base", name: "Babylon 5", primaryType: "Location", ambassador: false },
      { instanceId: "ash", name: "Ash", primaryType: "Aftermath", ambassador: false },
      { instanceId: "chaos", name: "Chaos", primaryType: "Aftermath", ambassador: false },
      { instanceId: "delenn", name: "Delenn", primaryType: "Character", ambassador: true },
      { instanceId: "ivanova", name: "Ivanova", primaryType: "Character", ambassador: false },
    ];
    const alpha = fieldPosition(cards[1]!, cards);
    const zeta = fieldPosition(cards[0]!, cards);
    const base = fieldPosition(cards[2]!, cards);
    const ash = fieldPosition(cards[3]!, cards);
    const chaos = fieldPosition(cards[4]!, cards);
    const delenn = fieldPosition(cards[5]!, cards);
    const ivanova = fieldPosition(cards[6]!, cards);
    expect(alpha.x).toBeLessThan(zeta.x);
    expect(zeta.y).toBeCloseTo(alpha.y);
    expect(zeta.x - alpha.x).toBeGreaterThan(CARD_WIDTH);
    expect(base.x).toBeGreaterThan(zeta.x);
    expect(base.x-zeta.x-CARD_WIDTH).toBeGreaterThan(zeta.x-alpha.x-CARD_WIDTH);
    expect(ash.x).toBeLessThan(chaos.x);
    expect(ash.z).toBeGreaterThan(ivanova.z);
    expect(delenn.z).toBeCloseTo(ivanova.z);
    expect(ivanova.z).toBeLessThan(alpha.z);
  });

  it("preserves a type break when dense supporting groups overlap within their own type", () => {
    const cards:FieldCard[]=Array.from({length:12},(_,i)=>({instanceId:`s-${i}`,name:`Card ${String(i).padStart(2,"0")}`,
      primaryType:i<8?"Character":"Fleet",placementArea:"support",ambassador:false}));
    const lastCharacter=fieldPosition(cards[7],cards),firstFleet=fieldPosition(cards[8],cards);
    expect(firstFleet.x-lastCharacter.x-CARD_WIDTH).toBeCloseTo(CARD_WIDTH*0.22);
    expect(fieldPosition(cards[1],cards).x-fieldPosition(cards[0],cards).x).toBeLessThan(CARD_WIDTH);
  });

  it("uses the empty aftermath-side space but reserves real aftermath stacks and the deck", () => {
    const support:FieldCard={instanceId:"support",name:"Support",primaryType:"Fleet",ambassador:false};
    const empty=fieldPosition(support,[support]);
    const deck=deckPosition(0,1);
    // The deck lies along the board's near edge, below the supporting row, so the row cannot run into it.
    expect(deck.z-CARD_HEIGHT/2).toBeGreaterThan(empty.z+CARD_HEIGHT/2);
    expect(empty.x).toBeLessThan(-CARD_WIDTH*2);
    const aftermath:FieldCard={instanceId:"aftermath",name:"Aftermath",primaryType:"Aftermath",ambassador:false,footprint:{left:CARD_WIDTH/2,right:2}};
    const occupied=fieldPosition(support,[support,aftermath]);
    expect(occupied.x-CARD_WIDTH/2).toBeGreaterThan(fieldPosition(aftermath,[support,aftermath]).x+2);
    expect(occupied.x).toBeGreaterThan(empty.x);
  });

  it("splits twelve supporting characters into three short piles", () => {
    const cards:FieldCard[]=Array.from({length:12},(_,index)=>({instanceId:`pile-${index}`,name:`Character ${String(index).padStart(2,"0")}`,
      primaryType:"Character",placementArea:"support",ambassador:false}));
    const positions=cards.map(card=>fieldPosition(card,cards));
    const bases=positions.filter(position=>position.y===CARD_THICKNESS/2);
    expect(bases).toHaveLength(3);
    expect(new Set(bases.map(position=>position.x)).size).toBe(3);
    expect(Math.max(...positions.map(position=>position.y))-CARD_THICKNESS/2).toBeLessThan(4*(CARD_THICKNESS+0.012));
  });

  it("uses two separated character piles when other rotated card types also need space", () => {
    const types=[...Array(12).fill("Character"),...Array(5).fill("Fleet"),...Array(3).fill("Group"),...Array(3).fill("Location")];
    const cards:FieldCard[]=types.map((primaryType,index)=>({instanceId:`mixed-${index}`,name:`Card ${String(index).padStart(2,"0")}`,
      primaryType,placementArea:"support",ambassador:false,footprint:{left:index%5===1?CARD_HEIGHT/2:CARD_WIDTH/2,right:index%5===1?CARD_HEIGHT/2:CARD_WIDTH/2}}));
    const poses=cards.map(card=>fieldPosition(card,cards));
    expect(poses.slice(0,12).filter(pose=>pose.y===CARD_THICKNESS/2)).toHaveLength(2);
    const piles:Array<{left:number;right:number}>=[];
    cards.forEach((card,index)=>{
      const pose=poses[index];
      if(pose.y===CARD_THICKNESS/2)piles.push({left:Infinity,right:-Infinity});
      const pile=piles[piles.length-1];
      pile.left=Math.min(pile.left,pose.x-card.footprint!.left);pile.right=Math.max(pile.right,pose.x+card.footprint!.right);
    });
    piles.slice(1).forEach((pile,index)=>expect(pile.left-piles[index].right).toBeGreaterThan(CARD_WIDTH*0.1));
  });

  it("lays a crowded inner circle side by side in the framed table beside an ambassador with many attachments", () => {
    const ambassador: FieldCard = { instanceId: "amb", name: "Lord Mollari", primaryType: "Character", ambassador: true, footprint: { left: CARD_WIDTH / 2, right: CARD_WIDTH * 1.6 } };
    const circle: FieldCard[] = ["Lord Refa", "Morden", "Na'Far", "Vir Cotto"].map(name => ({ instanceId: name, name, primaryType: "Character", ambassador: false }));
    const cards = [ambassador, ...circle];
    const xs = circle.map(card => fieldPosition(card, cards).x);
    xs.slice(1).forEach((x, i) => expect(x - xs[i]!).toBeGreaterThanOrEqual(CARD_WIDTH));
    for (const aspect of [16 / 9, 4 / 3]) for (const inset of [0, 0.23]) {
      const camera = frameCamera("medium", aspect, inset);
      const edge = projectNdc({ x: xs[3]! + CARD_WIDTH / 2, y: 0, z: fieldPosition(circle[3]!, cards).z }, camera).x;
      expect(Math.abs(edge)).toBeLessThan(1);
    }
  });

  it("spreads sparse character rows and gradually packs growing rows without shrinking faces", () => {
    const row = (count: number, support: boolean): FieldCard[] => Array.from({ length: count }, (_, i) => ({
      instanceId: `c${i}`, name: `Character ${String(i).padStart(2, "0")}`, primaryType: "Character", ambassador: false,
      ...(support ? { placementArea: "support" } : {}),
    }));
    for (const support of [false, true]) {
      const sparse = row(3, support), dense = row(18, support);
      const sparsePitch = fieldPosition(sparse[1]!, sparse).x - fieldPosition(sparse[0]!, sparse).x;
      const densePitch = fieldPosition(dense[1]!, dense).x - fieldPosition(dense[0]!, dense).x;
      expect(sparsePitch).toBeGreaterThan(CARD_WIDTH);
      expect(densePitch).toBeGreaterThan(0);
      expect(densePitch).toBeLessThan(CARD_WIDTH);
      expect(fieldPosition(dense[17]!, dense).x - fieldPosition(dense[0]!, dense).x).toBeLessThanOrEqual(CARD_WIDTH * (support ? 8.36 : 5.31));
      expect(fieldPosition(dense[2]!, [...dense].reverse())).toEqual(fieldPosition(dense[2]!, dense));
    }
  });

  it("turns the opponent's hand and table toward them, and their deck back toward them", () => {
    const camera = frameCamera("medium", 16 / 9);
    const playerHand = layoutPose({ zone: "hand", order: 2, handCount: 5, deckCount: 16, camera });
    const playerDeck = layoutPose({ zone: "deck", order: 0, handCount: 5, deckCount: 16, camera });
    const opponentHand = layoutPose({ zone: "hand", order: 2, handCount: 5, deckCount: 16, seat: "opponent", camera });
    const opponentTable = layoutPose({ zone: "table", order: 1, handCount: 5, deckCount: 16, seat: "opponent", camera });
    const opponentDeck = layoutPose({ zone: "deck", order: 0, handCount: 5, deckCount: 16, seat: "opponent", camera });
    const support: FieldCard = { instanceId: "wing", name: "Wing", primaryType: "Fleet", ambassador: false };
    const supportEdge = projectNdc({ x: 0, y: 0, z: fieldPosition(support, [support]).z + CARD_HEIGHT / 2 }, camera);
    const handY = projectNdc(playerHand.position, camera).y;
    expect(playerHand.position.y).toBeGreaterThan(0);

    expect(handY).toBeLessThan(supportEdge.y - 0.08);
    expect(supportEdge.y - handY).toBeLessThan(0.5);

    expect(projectNdc(opponentHand.position, camera).y).toBeGreaterThan(0.7);
    expect(projectNdc(opponentHand.position, camera).y).toBeGreaterThan(-supportEdge.y);
    expect(opponentHand.rotation.x).toBeCloseTo(Math.PI);
    expect(opponentHand.scale ?? 1).toBeGreaterThan(0);
    expect(opponentHand.scale ?? 1).toBeLessThan(1);
    expect(playerHand.rotation.x).toBeCloseTo(camera.beta);
    expect(playerHand.rotation.z).toBeCloseTo(0);
    const playerEdge = layoutPose({ zone: "hand", order: 0, handCount: 5, deckCount: 16, camera });
    const opponentEdge = layoutPose({ zone: "hand", order: 0, handCount: 5, deckCount: 16, seat: "opponent", camera });
    expect(Math.abs(playerEdge.rotation.y)).toBeGreaterThan(0);
    expect(Math.abs(opponentEdge.rotation.z)).toBeGreaterThan(0);
    expect(Math.abs(handPosition(1, 5).x - handPosition(0, 5).x)).toBeLessThan(CARD_WIDTH);
    expect(Math.abs(projectNdc(layoutPose({ zone: "hand", order: 0, handCount: 5, deckCount: 16, seat: "opponent", camera }).position, camera).x
      - projectNdc(layoutPose({ zone: "hand", order: 4, handCount: 5, deckCount: 16, seat: "opponent", camera }).position, camera).x)).toBeGreaterThan(0.2);
    expect(opponentTable.rotation.y).toBeCloseTo(Math.PI);
    expect(opponentTable.rotation.x).toBe(0);
    expect(opponentDeck.rotation.x).toBeCloseTo(Math.PI);
    expect(opponentDeck.rotation.y).toBeCloseTo(Math.PI);
    expect(playerDeck.rotation.y).toBe(0);
    expect(opponentDeck.position.x).toBeLessThan(0);
  });

  it("lays each discard pile face-up beside that seat's deck", () => {
    const player = layoutPose({ zone: "discard", order: 0, handCount: 0, deckCount: 1, discardCount: 2 });
    const under = layoutPose({ zone: "discard", order: 1, handCount: 0, deckCount: 1, discardCount: 2 });
    const deck = layoutPose({ zone: "deck", order: 0, handCount: 0, deckCount: 1 });
    expect(player.rotation.x).toBe(0);
    expect(player.position.y).toBeGreaterThan(under.position.y);
    expect(player.position.z).toBeCloseTo(deck.position.z);
    expect(player.position.x).toBeLessThan(deck.position.x);
    expect(deck.position.x - player.position.x).toBeGreaterThan(CARD_WIDTH * 0.9);
    const opponent = layoutPose({ zone: "discard", order: 0, handCount: 0, deckCount: 1, discardCount: 1, seat: "opponent" });
    expect(opponent.position.z).toBeCloseTo(-player.position.z);
    expect(opponent.position.x).toBeCloseTo(player.position.x);
    expect(opponent.rotation.x).toBe(0);
    expect(opponent.rotation.y).toBeCloseTo(Math.PI);
  });

  it("stacks the next draw on top of the deck and lays those cards face down", () => {
    expect(deckPosition(0, 5).y).toBeGreaterThan(deckPosition(4, 5).y);
    const pose = layoutPose({ zone: "deck", order: 0, handCount: 5, deckCount: 16 });
    expect(pose.rotation.x).toBeCloseTo(Math.PI);
    expect(layoutPose({ zone: "hand", order: 2, handCount: 5, deckCount: 16 }).rotation.x).toBeCloseTo(frameCamera("medium", 16 / 9).beta);
  });

  it("frames three elevations with the player side near the camera", () => {
    const low = frameCamera("low", 16 / 9);
    const medium = frameCamera("medium", 1920 / 1080);
    const high = frameCamera("high", 1366 / 768);
    expect(low.beta).toBeCloseTo(cameraBeta("low"));
    expect(medium.beta).toBeCloseTo(Math.PI / 2 - (50 * Math.PI) / 180);
    expect(high.beta).toBeCloseTo(cameraBeta("high"));
    expect(low.beta).toBeGreaterThan(medium.beta);
    expect(medium.beta).toBeGreaterThan(high.beta);
    expect(medium.alpha).toBe(CAMERA_ALPHA);
    expect(medium.position.z).toBeGreaterThan(medium.target.z);
    expect(medium.position.y).toBeGreaterThan(medium.target.y);
    expect(medium.radius).toBeGreaterThan(0);
    const inset = 292 / 1586;
    const shifted = frameCamera("medium", 1586 / 628, inset);
    expect(Math.abs(projectNdc({ x: 0, y: 0, z: 0 }, shifted).x - inset)).toBeLessThan(0.04);
    expect(Math.abs(projectNdc({ x: 0, y: 0, z: 0 }, medium).x)).toBeLessThan(0.04);
    expect(Number.isFinite(low.radius)).toBe(true);
    expect(Number.isFinite(high.radius)).toBe(true);
  });

  it("keeps the inner row clear of the single center divider", () => {
    const character: FieldCard = { instanceId: "ivanova", name: "Ivanova", primaryType: "Character", ambassador: false };
    const innerEdge = fieldPosition(character, [character]).z - CARD_HEIGHT / 2;
    const divider = tableDivider();
    expect(divider.position.z).toBe(0);
    expect(innerEdge).toBeGreaterThan(divider.depth / 2 + 0.8);
  });

  it("previews every source at equal screen size and keeps all four corners in view", () => {
    for (const preset of ["low", "medium", "high"] as const) {
      for (const aspect of [16 / 9, 4 / 3, 9 / 16]) {
        const camera = frameCamera(preset, aspect, 0.18);
        for (const seat of ["player", "opponent"] as const) {
          for (const zone of ["hand", "table"] as const) {
            for (const order of [0, 4]) {
              const base = layoutPose({ zone, order, handCount: 5, deckCount: 16, seat, camera });
              const pose = hoverPose(base, camera);
              const center = projectNdc(pose.position, camera);
              expect(CARD_HEIGHT * pose.scale! / (center.depth * camera.tanY)).toBeCloseTo(PREVIEW_HEIGHT_NDC);
              expect(pose.rotation.x).toBeCloseTo(camera.beta);
              expect(pose.rotation.y).toBe(0);
              const rotation = Matrix.RotationYawPitchRoll(pose.rotation.y, pose.rotation.x, pose.rotation.z);
              for (const x of [-CARD_WIDTH / 2, CARD_WIDTH / 2]) {
                for (const z of [-CARD_HEIGHT / 2, CARD_HEIGHT / 2]) {
                  const corner = Vector3.TransformCoordinates(new Vector3(x, 0, z).scale(pose.scale!), rotation)
                    .add(new Vector3(pose.position.x, pose.position.y, pose.position.z));
                  const projected = projectNdc(corner, camera);
                  expect(Math.abs(projected.x)).toBeLessThanOrEqual(0.951);
                  expect(Math.abs(projected.y)).toBeLessThanOrEqual(0.951);
                }
              }
              expect(sampleHoverMotion(base, pose, 1).scale).toBeCloseTo(pose.scale!);
            }
          }
        }
      }
    }
  });

  it("anchors the fan across cameras and hand sizes", () => {
    for (const preset of ["low", "medium", "high"] as const) {
      for (const aspect of [16 / 9, 4 / 3, 9 / 16]) {
        const camera = frameCamera(preset, aspect);
        for (const count of [1, 5, 10]) {
          for (let index = 0; index < count; index++) {
            const base = layoutPose({ zone: "hand", order: index, handCount: count, deckCount: 16, camera });
            const center = projectNdc(base.position, camera);
            expect(center.y).toBeLessThan(-0.8);
            expect(center.y).toBeGreaterThan(-1);
            const focus = handFocusPose(base, camera);
            expect(projectNdc(focus.position, camera).y).toBeCloseTo(-0.95 + PREVIEW_HEIGHT_NDC / 2);
            expect(focus.rotation.y).toBe(0);
            const drag = projectNdc(handDragPose(0.2, 0.1, base, camera).position, camera);
            expect(drag.x).toBeCloseTo(0.2);
            expect(drag.y).toBeCloseTo(0.1);
          }
        }
      }
    }
  });

  it("keeps fanned hand faces parallel with non-intersecting depth layers", () => {
    for (const preset of ["low", "medium", "high"] as const) {
      for (const aspect of [16 / 9, 4 / 3, 9 / 16]) {
        const camera = frameCamera(preset, aspect);
        for (const count of [1, 5, 10]) {
          let previousNear = Infinity;
          for (let order = 0; order < count; order++) {
            const pose = layoutPose({ zone: "hand", order, handCount: count, deckCount: 16, camera });
            const rotation = Matrix.RotationYawPitchRoll(pose.rotation.y, pose.rotation.x, pose.rotation.z);
            let near = Infinity;
            let far = -Infinity;
            const faceDepths: number[] = [];
            for (const x of [-CARD_WIDTH / 2, CARD_WIDTH / 2]) {
              for (const z of [-CARD_HEIGHT / 2, CARD_HEIGHT / 2]) {
                for (const y of [-(CARD_THICKNESS / 2 + 0.004), CARD_THICKNESS / 2 + 0.004]) {
                  const corner = Vector3.TransformCoordinates(new Vector3(x, y, z).scale(pose.scale!), rotation)
                    .add(new Vector3(pose.position.x, pose.position.y, pose.position.z));
                  const depth = projectNdc(corner, camera).depth;
                  near = Math.min(near, depth);
                  far = Math.max(far, depth);
                  if (y > 0) faceDepths.push(depth);
                }
              }
            }
            expect(Math.max(...faceDepths) - Math.min(...faceDepths)).toBeLessThan(1e-6);
            expect(far).toBeLessThan(previousNear);
            previousNear = near;
          }
        }
      }
    }
  });

  it("keeps both hands and their full card surfaces above the table at every elevation", () => {
    for (const preset of ["low", "medium", "high"] as const) {
      for (const aspect of [16 / 9, 2.5, 4 / 3, 9 / 16]) {
        const camera = frameCamera(preset, aspect, 0.18);
        for (const seat of ["player", "opponent"] as const) {
          for (const count of [1, 5, 10]) {
            for (let order = 0; order < count; order++) {
              const base = layoutPose({ zone: "hand", order, handCount: count, deckCount: 16, seat, camera });
              const poses = seat === "player"
                ? [base, handFocusPose(base, camera), handDragPose(0, -1, base, camera)]
                : [base];
              for (const pose of poses) {
                const rotation = Matrix.RotationYawPitchRoll(pose.rotation.y, pose.rotation.x, pose.rotation.z);
                for (const x of [-CARD_WIDTH / 2, CARD_WIDTH / 2]) {
                  for (const z of [-CARD_HEIGHT / 2, CARD_HEIGHT / 2]) {
                    const corner = Vector3.TransformCoordinates(new Vector3(x, 0, z).scale(pose.scale ?? 1), rotation);
                    expect(pose.position.y + corner.y).toBeGreaterThan(0.05);
                  }
                }
              }
            }
          }
        }
      }
    }
  });

  it("uses the published durations and snaps reduced motion", () => {
    expect(motionDuration("draw", false)).toBe(DRAW_MS);
    expect(motionDuration("play", false)).toBe(PLAY_MS);
    expect(motionDuration("inspect-open", false)).toBe(INSPECT_MS);
    expect(motionDuration("inspect-close", false)).toBe(INSPECT_MS);
    expect(motionDuration("draw", true)).toBe(0);
  });

  it("arcs a draw and settles a play on the destination pose", () => {
    const from = layoutPose({ zone: "deck", order: 0, handCount: 5, deckCount: 16 });
    const to = layoutPose({ zone: "hand", order: 5, handCount: 6, deckCount: 15 });
    const start = sampleCardMotion("draw", from, to, 0);
    const mid = sampleCardMotion("draw", from, to, 0.5);
    const end = sampleCardMotion("draw", from, to, 1);
    expect(start.rotation.x).toBeCloseTo(from.rotation.x);
    expect(start.position.x).toBeCloseTo(from.position.x);
    expect(mid.position.y).toBeGreaterThan((from.position.y + to.position.y) / 2);
    expect(end.position.x).toBeCloseTo(to.position.x);
    expect(end.position.y).toBeCloseTo(to.position.y);
    expect(end.rotation.x).toBeCloseTo(to.rotation.x);

    const played = sampleCardMotion("play", to, layoutPose({ zone: "table", order: 3, handCount: 4, deckCount: 15 }), 1);
    expect(played.rotation.y).toBeCloseTo(0);
    expect(played.position.z).toBeCloseTo(tableSlotPosition(3).z);
  });
});
