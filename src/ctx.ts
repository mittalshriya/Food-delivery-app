import type { LanguageModel } from 'ai';
import type { Config } from './config.js';
import type { Db } from './db/index.js';
import type { AppEvents } from './events.js';
import type { Catalogue } from './services/catalogue.js';
import type { Simulator } from './services/simulator.js';

export interface Ctx {
  db: Db;
  config: Config;
  catalogue: Catalogue;
  events: AppEvents;
  simulator: Simulator;
  /** Language model for Genie. Undefined means /api/chat answers 503 AGENT_NOT_CONFIGURED. */
  model?: LanguageModel | undefined;
  now(): number;
}
