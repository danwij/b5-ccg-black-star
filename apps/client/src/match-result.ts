import type { SeatObservation } from "@b5/rules-api";

export interface MatchResult { key: string; title: string; detail: string; announcement: string }

export function matchResult(observation: SeatObservation): MatchResult | null {
  if (observation.status !== "finished") return null;
  if (observation.factions.find(seat => seat.seatId === observation.recipient)?.forfeitCause === "concession") {
    return { key: JSON.stringify([observation.recipient, "concession"]), title: "You conceded",
      detail: "You ended the game early. This counts as a loss.", announcement: "You conceded. This counts as a loss." };
  }
  const name = (seat: string) => observation.factions.find(entry => entry.seatId === seat)?.displayName ?? seat;
  const race = observation.winners.length ? observation.raceTeams?.find(team => observation.winners.every(winner => team.seatIds.includes(winner.seatId))) : undefined;
  if (race) {
    const title = race.seatIds.includes(observation.recipient) ? "Your race wins!" : `${race.race} wins!`;
    const detail = `${race.seatIds.map(name).join(" and ")} win together.`;
    return { key: JSON.stringify([observation.recipient, observation.winners]), title, detail, announcement: `${title} ${detail}` };
  }
  const names = observation.winners.map(winner => observation.factions.find(seat => seat.seatId === winner.seatId)?.displayName ?? winner.seatId);
  const title = names.length > 1 ? "Shared victory!" : observation.winners[0]?.seatId === observation.recipient
    ? "You won!" : names.length ? `${names[0]} wins!` : "Match finished";
  const detail = names.length > 1 ? `${names.join(" and ")} share the victory.`
    : names.length ? `${names[0]} is the winner.` : "This match ended without a winner.";
  return { key: JSON.stringify([observation.recipient, observation.winners]), title, detail, announcement: `${title} ${detail}` };
}
