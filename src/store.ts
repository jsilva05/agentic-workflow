import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import {
  AGENTIC_DIR,
  ASKS_DIR,
  AskMeta,
  CONFIG_FILE,
  ProjectConfig,
  askPaths,
  nextAskId,
  parseEventsJsonl,
  serializeEvent,
  type AgenticEvent,
  type AskId,
} from "./formats/index.js";

/** Events are written without ts/askId; the store stamps them. */
export type NewEvent = AgenticEvent extends infer E ? (E extends AgenticEvent ? Omit<E, "ts" | "askId"> : never) : never;

/**
 * Everything the orchestrator reads or writes in a project goes through here,
 * validated against the formats on the way in and out.
 */
export class ProjectStore {
  constructor(
    readonly root: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  loadConfig(): ProjectConfig {
    const path = join(this.root, AGENTIC_DIR, CONFIG_FILE);
    if (!existsSync(path)) throw new Error(`No ${AGENTIC_DIR}/${CONFIG_FILE} here. Run "orchestrator init" first.`);
    return parseFile(path, ProjectConfig);
  }

  listAskIds(): AskId[] {
    const dir = join(this.root, ASKS_DIR);
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((d) => /^ASK-\d+$/.test(d))
      .sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)));
  }

  /** Reserve a new ask folder and write its first ask.json. */
  createAsk(build: (id: AskId, nowIso: string) => AskMeta): AskMeta {
    const id = nextAskId(this.listAskIds());
    mkdirSync(askPaths(this.root, id).dir, { recursive: true });
    const meta = build(id, this.nowIso());
    this.saveAsk(meta);
    return meta;
  }

  loadAsk(id: AskId): AskMeta {
    const path = askPaths(this.root, id).meta;
    if (!existsSync(path)) throw new Error(`${id} not found`);
    return parseFile(path, AskMeta);
  }

  saveAsk(meta: AskMeta): AskMeta {
    const saved = AskMeta.parse({ ...meta, updatedAt: this.nowIso() });
    writeFileSync(askPaths(this.root, meta.id).meta, JSON.stringify(saved, null, 2) + "\n");
    return saved;
  }

  appendEvent(id: AskId, event: NewEvent): AgenticEvent {
    const full = { ...event, ts: this.nowIso(), askId: id } as AgenticEvent;
    appendFileSync(askPaths(this.root, id).events, serializeEvent(full));
    return full;
  }

  loadEvents(id: AskId): AgenticEvent[] {
    const path = askPaths(this.root, id).events;
    return existsSync(path) ? parseEventsJsonl(readFileSync(path, "utf8")) : [];
  }

  nowIso(): string {
    return this.now().toISOString();
  }
}

function parseFile<T extends z.ZodType>(path: string, schema: T): z.infer<T> {
  const result = schema.safeParse(JSON.parse(readFileSync(path, "utf8")));
  if (!result.success) throw new Error(`${path}: ${z.prettifyError(result.error)}`);
  return result.data;
}
