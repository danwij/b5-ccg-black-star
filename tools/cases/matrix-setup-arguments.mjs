// Setup IDs only. The original effect assertions remain literal source oracles in the case templates.
export function elderMarkFixtureSerials(row, original) {
  const subject = row.args?.subject;
  const event = subject === "owner:256" || subject === "owner:261";
  if (!event && subject !== "owner:108" && subject !== "owner:1242") {
    throw Error("Unexpected Elder Mark Pressure printing " + subject);
  }
  if (row.shape !== "e1dc97bb5e69f775" || original.name !== row.name || !original.passed ||
      original.assertions !== 1 || original.commands.length !== 9 || original.finals.length !== 1) {
    throw Error("Unexpected Elder Mark Pressure capture " + row.name);
  }

  const command = original.commands[8];
  const before = JSON.parse(original.commands[7].state);
  const state = JSON.parse(command.state);
  const printed = Object.values(state.instances).filter(card => card.definitionId === subject && card.ownerSeat === "seat-human");
  const prefix = "elder-mark-character-";
  const marked = instances => Object.values(instances).filter(card => card.definitionId.startsWith(prefix));
  const created = marked(state.instances);
  if (command.kind !== "submitChoice" || command.actor !== "seat-human" || !command.ok || command.args.optionIds?.length !== 1 ||
      printed.length !== 1 || command.args.optionIds[0] !== (event ? "play:" : "declare:") + printed[0].id ||
      !Number.isSafeInteger(before.nextSerial) || before.nextSerial < 1 ||
      printed[0].id !== "matrix-" + subject.replaceAll(":", "-") + "-" + before.nextSerial ||
      marked(before.instances).length !== 0 || created.length !== (event ? 5 : 1)) {
    throw Error("Unexpected Elder Mark Pressure fixture setup " + row.name);
  }
  const numbers = created.map(card => {
    const suffix = card.definitionId.slice(prefix.length);
    return /^[1-9]\d*$/.test(suffix) ? Number(suffix) : NaN;
  });
  const start = numbers[0];
  const mark = subject === "owner:108" || subject === "owner:261" ? "shadow" : "vorlon";
  if (!Number.isSafeInteger(start) || created.some((card,index) => {
    const seat = event && index !== 4 ? "seat-human" : "seat-narn";
    return !Number.isSafeInteger(numbers[index]) || numbers[index] !== start + index ||
      card.id !== "matrix-" + card.definitionId + "-" + (before.nextSerial + 1 + index) ||
      card.ownerSeat !== seat || card.controllerSeat !== seat || card.zone !== "support";
  }) || (event ? created[2].marks[mark] !== 1 : created[0].marks[mark] !== 2)) {
    throw Error("Unexpected Elder Mark Pressure synthetic IDs or setup state " + row.name);
  }
  return numbers.map(String);
}


// The private contingency is cloned with a module-wide serial. Regenerate its
// identity from the observed setup so command and state comparisons stay exact.
export function inspectionFixtureSerials(row, original) {
  if (row.shape !== "7d497a069c6adada" || row.args?.subject !== "owner:1006" ||
      original.name !== row.name || !original.passed || original.assertions !== 3 ||
      original.commands.length !== 11 || original.finals.length !== 1) {
    throw Error("Unexpected No Surprises capture " + row.name);
  }

  const [setup, declaration, review, verdict] = original.commands.slice(7);
  const before = JSON.parse(setup.state);
  const declared = JSON.parse(declaration.state);
  const reviewed = JSON.parse(review.state);
  const final = JSON.parse(original.finals[0]);
  const prefix = "fixture-inspection-";
  const clones = snapshot => Object.values(snapshot.instances).filter(card => card.definitionId.startsWith(prefix));
  const created = clones(declared);
  const clone = created[0];
  const serial = clone?.definitionId.slice(prefix.length);
  const sourceId = "matrix-owner-1006-" + before.nextSerial;
  const humanChoice = (command, option) => command.kind === "submitChoice" && command.engine === 0 &&
    command.actor === "seat-human" && command.ok && command.args.optionIds?.length === 1 &&
    command.args.optionIds[0] === option;
  if (clones(before).length || created.length !== 1 || !/^[1-9]\d*$/.test(serial ?? "") ||
      !Number.isSafeInteger(Number(serial)) || !Number.isSafeInteger(before.nextSerial) ||
      declared.instances[sourceId]?.definitionId !== "owner:1006" ||
      clone.id !== "matrix-" + clone.definitionId + "-" + (before.nextSerial + 1) ||
      clone.ownerSeat !== "seat-narn" || clone.controllerSeat !== "seat-narn" ||
      clone.zone !== "support" || clone.faceDown !== true ||
      !humanChoice(declaration, "declare:" + sourceId) || !humanChoice(review, "done") ||
      reviewed.pending?.resume.flow !== "conflict-verdict-choice" ||
      !reviewed.pending.options.some(option => option.id === clone.id && option.label === "Fixture Contingency A") ||
      !humanChoice(verdict, clone.id) || final.instances[clone.id]?.definitionId !== clone.definitionId ||
      final.instances[clone.id].zone !== "discard" || final.instances[clone.id].faceDown !== false) {
    throw Error("Unexpected No Surprises fixture setup " + row.name);
  }
  return [serial];
}


// United Fleet fixtures name the two sacrificed fleets with a module-wide
// counter. Recover their setup identities without altering replay comparison.
export function unitedFleetFixtureSerials(row, original) {
  const subject = row.args?.subject;
  const interaction = row.args?.interactionType;
  const repeatsSponsorship = row.shape === "e366fe733844a9e8" &&
    (interaction === "fleet" || (interaction === "character" && subject === "owner:1291"));
  const singleSponsorship = row.shape === "e1bb916117d93510" && (
    (interaction === undefined && (subject === "owner:520" || subject === "owner:1291")) ||
    (interaction === "character" && (subject === "owner:520" || subject === "owner:1529"))
  );
  if ((!repeatsSponsorship && !singleSponsorship) || !["owner:520", "owner:1291", "owner:1529"].includes(subject) ||
      original.name !== row.name || !original.passed || original.assertions !== (repeatsSponsorship ? 9 : 8) ||
      original.commands.length !== (repeatsSponsorship ? 12 : 10) || original.finals.length !== 1) {
    throw Error("Unexpected United Fleet capture " + row.name);
  }

  const before = JSON.parse(original.commands[7].state);
  const choices = original.commands.slice(8);
  const offered = JSON.parse(choices[0].state);
  const prefix = "fixture-united-fleet-";
  const created = snapshot => Object.values(snapshot.instances).filter(card => card.definitionId.startsWith(prefix));
  const pieces = created(offered);
  const leftSerial = pieces[0]?.definitionId.slice(prefix.length);
  const serial = Number(leftSerial);
  const baseSerial = before.nextSerial;
  const subjectId = "matrix-" + subject.replaceAll(":", "-") + "-" + baseSerial;
  if (!/^[1-9]\d*$/.test(leftSerial ?? "") || !Number.isSafeInteger(serial + 1) ||
      !Number.isSafeInteger(baseSerial) || baseSerial < 1 || created(before).length || pieces.length !== 2 ||
      offered.instances[subjectId]?.definitionId !== subject || pieces.some((piece, index) =>
        piece.definitionId !== prefix + (serial + index) ||
        piece.id !== "matrix-" + piece.definitionId + "-" + (baseSerial + 1 + index) ||
        piece.ownerSeat !== "seat-human" || piece.controllerSeat !== "seat-human" || piece.zone !== "support"
      )) {
    throw Error("Unexpected United Fleet fixture identities " + row.name);
  }

  const options = [["united-fleet:" + subjectId], pieces.map(piece => piece.id)];
  if (choices.some((choice, index) => {
    const expected = options[index % 2];
    return choice.kind !== "submitChoice" || choice.engine !== 0 || choice.actor !== "seat-human" || !choice.ok ||
      choice.args.optionIds?.length !== expected.length ||
      expected.some((id, optionIndex) => choice.args.optionIds[optionIndex] !== id);
  })) {
    throw Error("Unexpected United Fleet choice identities " + row.name);
  }
  return [leftSerial];
}


const inspectionAgendaCaptures = new Map([
  ["2931d767456a0741", { subject: "owner:1395", assertions: 1, followUp: ["seat-narn", "lock"] }],
  ["49a26c982446d81c", { subject: "owner:1103", assertions: 2, faceDown: true, followUp: ["seat-human", "owner:42"] }],
  ["a6189158a9fa26c6", { subject: "owner:482", assertions: 1 }],
]);

export function inspectionAgendaFixtureSerials(row, original) {
  const descriptor = inspectionAgendaCaptures.get(row.shape);
  if (!descriptor || row.args?.subject !== descriptor.subject ||
      original.name !== row.name || !original.passed || original.assertions !== descriptor.assertions ||
      original.commands.length !== (descriptor.followUp ? 10 : 9) || original.finals.length !== 1) {
    throw Error("Unexpected inspection agenda capture " + row.name);
  }

  const [setup, declaration, followUp] = original.commands.slice(7);
  const initial = JSON.parse(setup.state);
  const declared = JSON.parse(declaration.state);
  const final = JSON.parse(original.finals[0]);
  const prefix = "fixture-inspection-";
  const clones = snapshot => Object.values(snapshot.instances).filter(card => card.definitionId.startsWith(prefix));
  const created = clones(declared);
  const agenda = created[0];
  const serial = agenda?.definitionId.slice(prefix.length);
  const sourceId = "matrix-" + descriptor.subject.replaceAll(":", "-") + "-" + initial.nextSerial;
  const isChoice = (command, actor, option) => command.kind === "submitChoice" && command.engine === 0 &&
    command.actor === actor && command.ok && command.args.optionIds?.length === 1 && command.args.optionIds[0] === option;
  if (clones(initial).length || created.length !== 1 || !/^[1-9]\d*$/.test(serial ?? "") ||
      !Number.isSafeInteger(Number(serial)) || !Number.isSafeInteger(initial.nextSerial) ||
      declared.instances[sourceId]?.definitionId !== descriptor.subject ||
      agenda.id !== "matrix-" + agenda.definitionId + "-" + (initial.nextSerial + 1) ||
      agenda.ownerSeat !== "seat-narn" || agenda.controllerSeat !== "seat-narn" ||
      agenda.zone !== "agenda" || agenda.faceDown !== Boolean(descriptor.faceDown) ||
      !isChoice(declaration, "seat-human", "declare:" + sourceId) ||
      (descriptor.followUp && !isChoice(followUp, ...descriptor.followUp)) ||
      final.instances[agenda.id]?.definitionId !== agenda.definitionId || final.instances[agenda.id].zone !== "agenda" || final.instances[agenda.id].faceDown !== false) {
    throw Error("Unexpected inspection agenda setup " + row.name);
  }
  return [serial];
}
