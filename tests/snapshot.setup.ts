import { readFileSync } from 'node:fs';
import { inject } from 'vitest';
import { useMemorySnapshot } from '../src/db/index.js';

useMemorySnapshot(new Blob([readFileSync(inject('dbSnapshot'))]));
