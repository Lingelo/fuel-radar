#!/usr/bin/env node

/**
 * Fallback of scripts/ci/carry-ev.sh: copies the live charging layer
 * (data/ev/) into FUEL_DATA_DIR so a fuel deploy keeps it. Always exits 0.
 */

import { pipelineConfig } from './lib/config.mjs';
import { mirrorLiveEv } from './lib/ev-publish.mjs';
import { annotate } from './lib/publish.mjs';

const cfg = pipelineConfig();
mirrorLiveEv(cfg)
  .then(({ copied, failed }) => {
    console.log(`ev mirror: copied ${copied.join(', ') || 'nothing'}${failed.length ? `, failed ${failed.join(', ')}` : ''}`);
    if (copied.length === 0) annotate('warning', 'ev mirror: no charging data carried over — this deploy has no charging layer until the next update-ev run');
  })
  .catch((err) => annotate('warning', `ev mirror: ${err.message}`))
  .finally(() => { process.exitCode = 0; });
