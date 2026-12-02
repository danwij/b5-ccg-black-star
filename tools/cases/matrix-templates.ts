import type { CaseFile, CaseTest, Step } from "./harness";

type RecordValue = Record<string, unknown>;

function record(value: unknown, location: string): RecordValue {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(location + " must be an object");
  }
  return value as RecordValue;
}

function list(value: unknown, location: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(location + " must be an array");
  return value;
}

function string(value: unknown, location: string): string {
  if (typeof value !== "string" || value.length === 0) throw new Error(location + " must be a nonempty string");
  return value;
}

function substitute(value: unknown, args: ReadonlyMap<string, string>, location: string): unknown {
  if (typeof value === "string") {
    return value.replace(/\$\{([^}]+)\}/g, (original, name: string) => args.get(name) ?? original);
  }
  if (Array.isArray(value)) return value.map(item => substitute(item, args, location));
  if (value !== null && typeof value === "object") {
    const entries = new Map<string, unknown>();
    for (const [key, child] of Object.entries(value)) {
      const bound = String(substitute(key, args, location));
      if (entries.has(bound)) throw new Error(location + " produces duplicate key " + bound);
      entries.set(bound, substitute(child, args, location));
    }
    return Object.fromEntries(entries);
  }
  return value;
}

/** Expand template parameters once. Leave runtime references to the case interpreter. */
export function expandCaseTemplates(input: unknown, file: string): CaseFile {
  const { templates: templateValues, instances: instanceValues, ...plain } = record(input, file);
  if (templateValues === undefined && instanceValues === undefined) return plain as CaseFile;

  const tests = (plain.tests === undefined ? [] : list(plain.tests, file + " tests")).slice() as CaseTest[];
  const names = new Set(tests.map(test => test.name));
  const templates = new Map<string, { params: string[]; steps: Step[]; notes?: string[] }>();
  for (const value of templateValues === undefined ? [] : list(templateValues, file + " templates")) {
    const template = record(value, file + " template");
    const id = string(template.id, file + " template id");
    const location = file + " template " + id;
    if (templates.has(id)) throw new Error(location + " is declared more than once");
    const params = list(template.params, location + " params").map(param => string(param, location + " parameter"));
    if (params.some(param => !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(param)) || new Set(params).size !== params.length) {
      throw new Error(location + " has invalid or duplicate parameter names");
    }
    const steps = list(template.steps, location + " steps").map(value => {
      const step = record(value, location + " step");
      string(step.op, location + " step op");
      return step as Step;
    });
    const notes = template.notes === undefined ? undefined
      : list(template.notes, location + " notes").map(note => string(note, location + " note"));
    templates.set(id, { params, steps, notes });
  }

  for (const value of instanceValues === undefined ? [] : list(instanceValues, file + " instances")) {
    const instance = record(value, file + " instance");
    const name = string(instance.name, file + " instance name");
    const location = file + " instance " + name;
    if (names.has(name)) throw new Error(location + " duplicates a test name");
    const id = string(instance.template, location + " template");
    const template = templates.get(id);
    if (!template) throw new Error(location + " references unknown template " + id);
    const args = record(instance.args, location + " args");
    const bindings = new Map<string, string>();
    for (const param of template.params) {
      if (!Object.hasOwn(args, param)) throw new Error(location + " is missing argument " + param);
      if (typeof args[param] !== "string") throw new Error(location + " argument " + param + " must be a string");
      bindings.set(param, args[param]);
    }
    for (const arg of Object.keys(args)) {
      if (!bindings.has(arg)) throw new Error(location + " has unexpected argument " + arg);
    }
    const steps = substitute(template.steps, bindings, location) as Step[];
    const notes = substitute(template.notes, bindings, location) as string[] | undefined;
    tests.push({ name, steps, ...(notes === undefined ? {} : { notes }) });
    names.add(name);
  }
  return { ...plain, tests } as CaseFile;
}
