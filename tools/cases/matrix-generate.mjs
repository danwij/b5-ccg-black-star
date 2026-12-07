#!/usr/bin/env node
import { createReadStream, existsSync } from "node:fs";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { withCaptureReader } from "./matrix-capture.ts";
import { elderMarkFixtureSerials, inspectionFixtureSerials, inspectionAgendaFixtureSerials, unitedFleetFixtureSerials } from "./matrix-setup-arguments.mjs";

const [captureArg, reportArg, caseArg] = process.argv.slice(2);
const matrix = caseArg ? resolve(caseArg) : fileURLToPath(new URL("../../packages/rules-fixtures/cases/matrix/", import.meta.url));
if (!captureArg || !reportArg) {
  throw new Error("Usage: node tools/cases/matrix-generate.mjs <capture directory> <fresh report directory> [case directory]");
}
const captures = resolve(captureArg);
const reports = resolve(reportArg);
const readJson = async path => JSON.parse(await readFile(path, "utf8"));
const run = await readJson(join(captures, "run.json"));
if (run.status !== "complete" || run.failed !== 0) throw new Error("Expected a complete passing matrix capture");
const shapes = new Map((await readJson(join(captures, "shapes.json"))).map(shape => [shape.id, shape]));
if (shapes.size !== run.shapes) throw new Error("Shape inventory does not match the capture manifest");

const files = new Map();
const templates = new Map();
for (const name of (await readdir(matrix, { withFileTypes: true })).filter(entry => entry.isFile() && entry.name.endsWith(".json")).map(entry => entry.name).sort()) {
  const values = await readJson(join(matrix, name));
  // Authored tables have hand-written rows and no recorded original: leave them as they are.
  if (values.authored === true) continue;
  if (!Array.isArray(values.templates) || !values.templates.length) throw new Error(name + " needs templates");
  const file = { name, values, instances: [], entries: [] };
  files.set(name, file);
  for (const template of values.templates) {
    if (templates.has(template.id)) throw new Error("Multiple definitions for shape " + template.id);
    if (!Array.isArray(template.params)) throw new Error(name + " template " + template.id + " needs params");
    templates.set(template.id, { template, file, rows: [] });
  }
}
if (!templates.size) throw new Error("No case templates were found under cases/matrix");

const routeFile = process.env.CASES_MATRIX_ROUTES ? resolve(process.env.CASES_MATRIX_ROUTES)
  : fileURLToPath(new URL("./matrix-routes.json", import.meta.url));
const routes = new Map();
for (const route of existsSync(routeFile) ? await readJson(routeFile) : []) {
  const { from, to, when } = route;
  if (typeof from !== "string" || typeof to !== "string" || from === to || !when || typeof when !== "object"
    || !Object.keys(when).length || Object.keys(when).some(key => !["args", "hasArgs", "notNameEndsWith", "nameIncludes", "subjectTypes", "notSubjectTypes"].includes(key))) {
    throw new Error("Invalid matrix shape route " + JSON.stringify(route));
  }
  if (when.args && Object.values(when.args).some(values =>
    !Array.isArray(values) || !values.length || values.some(value => typeof value !== "string"))) {
    throw new Error("Matrix route args must have nonempty string lists");
  }
  if (when.hasArgs && (!Array.isArray(when.hasArgs) || when.hasArgs.some(value => typeof value !== "string"))) {
    throw new Error("Matrix route hasArgs must list argument names");
  }
  for (const types of [when.subjectTypes, when.notSubjectTypes]) {
    if (types && (!Array.isArray(types) || !types.length || types.some(value => typeof value !== "string"))) {
      throw new Error("Matrix route subject-type selectors must list card types");
    }
  }
  for (const fragment of [when.notNameEndsWith, when.nameIncludes]) {
    if (fragment !== undefined && (typeof fragment !== "string" || !fragment)) {
      throw new Error("Matrix route title selectors must be nonempty strings");
    }
  }
  if (!routes.has(from)) routes.set(from, []);
  routes.get(from).push(route);
}

const catalogPath = fileURLToPath(new URL("../../packages/rules-fixtures/cases/generated/catalog.json", import.meta.url));
const needsSubjectType = [...routes.values()].some(list => list.some(route => route.when.subjectTypes || route.when.notSubjectTypes));
const catalog = needsSubjectType && existsSync(catalogPath) ? await readJson(catalogPath) : undefined;
function subjectType(row) {
  const type = row.args.subjectType ?? catalog?.[row.args.subject]?.primaryType;
  if (typeof type !== "string") throw new Error("No subject type for " + row.args.subject);
  return type;
}

function routeShape(row) {
  let shape = row.shape;
  const visited = new Set();
  while (routes.has(shape)) {
    if (visited.has(shape)) throw new Error("Cyclic shape route for " + row.name);
    visited.add(shape);
    const matches = routes.get(shape).filter(({ when }) =>
      Object.entries(when.args ?? {}).every(([key, values]) => values.includes(row.args[key]))
      && (when.hasArgs ?? []).every(key => typeof row.args[key] === "string")
      && (!when.subjectTypes || when.subjectTypes.includes(subjectType(row)))
      && (!when.notSubjectTypes || !when.notSubjectTypes.includes(subjectType(row)))
      && (when.nameIncludes === undefined || row.name.includes(when.nameIncludes))
      && (when.notNameEndsWith === undefined || !row.name.endsWith(when.notNameEndsWith)));
    if (matches.length > 1) throw new Error("Overlapping shape routes for " + row.name);
    if (!matches.length) break;
    shape = matches[0].to;
  }
  return shape;
}

const missing = new Map();
const untranslated = new Map();
const names = new Map();
const classified = new Set();
let instanceCount = 0;
let routedInstances = 0;
async function* classifications(file) {
  const input = createInterface({ input: createReadStream(join(captures, file)), crlfDelay: Infinity });
  for await (const line of input) {
    if (!line) continue;
    const row = JSON.parse(line);
    if (typeof row.name !== "string" || !row.name || typeof row.capture !== "string" ||
      !Number.isSafeInteger(row.offset) || row.offset < 0 ||
      !Number.isSafeInteger(row.bytes) || row.bytes <= 0) {
      throw new Error("Invalid classification in " + file);
    }
    const key = row.capture + ":" + row.offset;
    if (classified.has(key)) throw new Error("Duplicate capture classification for " + row.name);
    classified.add(key);
    yield row;
  }
}
for await (const row of classifications("instances.jsonl")) {
  if (!row.passed || !shapes.has(row.shape)) throw new Error("Invalid original instance " + row.name);
  instanceCount += 1;
  names.set(row.name, (names.get(row.name) ?? 0) + 1);
  const id = routeShape(row);
  if (id !== row.shape) routedInstances += 1;
  const entry = templates.get(id);
  if (entry) {
    entry.rows.push(row);
  } else {
    missing.set(id, (missing.get(id) ?? 0) + 1);
    const original = shapes.get(row.shape);
    const representative = original.representative;
    if (!untranslated.has(id) || (row.capture === representative.capture && row.line === representative.line)) {
      untranslated.set(id, { shape: id, recordedShape: row.shape, probes: original.probes, representative: row });
    }
  }
}
if (instanceCount !== run.instances) throw new Error("Instance index does not match the capture manifest");
const exclusions = new Map();
for await (const row of classifications("outOfScope.jsonl")) {
  if (typeof row.reason !== "string" || !row.reason) throw new Error("Missing scope reason for " + row.name);
  exclusions.set(row.reason, (exclusions.get(row.reason) ?? 0) + 1);
}
if (Object.keys(run.outOfScope).length !== exclusions.size
  || [...exclusions].some(([reason, count]) => run.outOfScope[reason] !== count)
  || classified.size !== run.total) {
  throw new Error("Scope exclusions and engine cases do not match the capture manifest");
}

const fixtureSerialReaders = new Map([
  ["e1dc97bb5e69f775", elderMarkFixtureSerials],
  ["7d497a069c6adada", inspectionFixtureSerials],
  ["2931d767456a0741", inspectionAgendaFixtureSerials],
  ["49a26c982446d81c", inspectionAgendaFixtureSerials],
  ["a6189158a9fa26c6", inspectionAgendaFixtureSerials],
  ["e366fe733844a9e8", unitedFleetFixtureSerials],
  ["e1bb916117d93510", unitedFleetFixtureSerials],
]);
const unused = [];
withCaptureReader(captures, readCapture => {
  for (const [id, { template, file, rows }] of templates) {
    if (!rows.length) {
      unused.push(id);
      continue;
    }
    const representative = shapes.get(id)?.representative;
    const priorRepresentative = rows.findIndex(row => row.capture === representative?.capture && row.line === representative?.line);
    const repIndex = Math.max(0, priorRepresentative);
    const otherRows = rows.filter((_, position) => position !== repIndex);
    const sampleSize = Math.min(3, otherRows.length);
    const samples = new Set([rows[repIndex]]);
    for (let n = 0; n < sampleSize; n += 1) {
      samples.add(otherRows[Math.floor(((n + 0.5) * otherRows.length) / sampleSize)]);
    }
    for (const row of rows) {
      let fixtureSerials;
      const args = Object.fromEntries(template.params.map(param => {
        const serialIndex = /^fixtureSerial([0-4])?$/.exec(param);
        const readFixtureSerials = serialIndex && fixtureSerialReaders.get(row.shape);
        if (readFixtureSerials) fixtureSerials ??= readFixtureSerials(row, readCapture(row));
        const setupArgument = serialIndex ? fixtureSerials?.[Number(serialIndex[1] ?? 0)] : undefined;
        const keyParameter = param === "subjectKey" ? "subject" : param === "peerKey" ? "peer" : undefined;
        const cardKey = keyParameter && row.args[keyParameter]?.replaceAll(":", "-");
        const arg = row.args[param] ?? cardKey ?? setupArgument;
        if (typeof arg !== "string") throw new Error(row.name + " has no argument " + param + " for shape " + id);
        return [param, arg];
      }));
      const { capture, offset, bytes, name: originalName } = row;
      // A full sweep includes different printings with the same counterpart display name.
      const name = names.get(originalName) > 1 ? originalName + " [peer " + row.args.peer + "]" : originalName;
      file.instances.push({ template: id, name, args });
      file.entries.push({ capture, offset, bytes, name, ...(name === originalName ? {} : { originalName }),
        shape: id, fullGates: samples.has(row) });
    }
  }
});

await mkdir(reports);
for (const { name, values, instances, entries } of files.values()) {
  const output = join(matrix, name);
  const temporary = output + "." + process.pid + ".tmp";
  await writeFile(temporary, JSON.stringify({ ...values, instances }, null, 2) + "\n", { flag: "wx" });
  await rename(temporary, output);
  if (entries.length) {
    await writeFile(join(reports, name), JSON.stringify({ captureDirectory: captures, entries }, null, 2) + "\n");
  }
}

const outOfScope = Object.values(run.outOfScope).reduce((a, b) => a + b, 0);
const missingInstances = [...missing.values()].reduce((a, b) => a + b, 0);
const summary = {
  sourceRevision: run.revision,
  total: run.total,
  generated: instanceCount - missingInstances,
  outOfScope,
  missingInstances,
  routedInstances,
  usedShapes: templates.size - unused.length,
  missingShapes: Object.fromEntries(missing),
  unused,
};
if (summary.generated + outOfScope + missingInstances !== summary.total) throw new Error("Matrix totals do not reconcile");
await writeFile(join(reports, "coverage.json"), JSON.stringify(summary, null, 2) + "\n");
const queue = [...untranslated.values()].map(item => ({ ...item, instances: missing.get(item.shape) }))
  .sort((a, b) => b.instances - a.instances || a.shape.localeCompare(b.shape));
await writeFile(join(reports, "queue.json"), JSON.stringify(queue, null, 2) + "\n");
console.log(summary.generated + " generated, " + outOfScope + " out of scope, " + missingInstances + " still need a template");
