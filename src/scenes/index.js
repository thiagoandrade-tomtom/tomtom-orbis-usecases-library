/* Scene registry. Keys must match the `mapType` field on a use-case entry.

   Each scene is a default export of an async function:
       (ctx: SceneContext, useCase: UseCase) => Promise<void>

   The context tracks every resource the scene adds, so scenes never need to
   write their own teardown logic. Just `ctx.addSource / addLayer / addMarker`.

   Adding a new use case = drop a file in this folder + register it here +
   add a row in data/use-cases.js. No other wiring required. */

import route       from './route.js';
import poi         from './_stubs/poi.js';
import multistop   from './_stubs/multistop.js';
import fleet       from './_stubs/fleet.js';
import packageScn  from './_stubs/package.js';
import delivery    from './_stubs/delivery.js';
import city        from './_stubs/city.js';
import density     from './_stubs/density.js';
import sport       from './_stubs/sport.js';
import hike        from './_stubs/hike.js';
import sharing     from './_stubs/sharing.js';
import ev          from './_stubs/ev.js';
import heatmap     from './_stubs/heatmap.js';
import traffic     from './_stubs/traffic.js';
import agent       from './_stubs/agent.js';

export const SCENES = {
  route,
  poi,
  multistop,
  fleet,
  package: packageScn,
  delivery,
  city,
  density,
  sport,
  hike,
  sharing,
  ev,
  heatmap,
  traffic,
  agent,
};

export function getScene(mapType) {
  const fn = SCENES[mapType];
  if (!fn) throw new Error(`No scene registered for mapType="${mapType}"`);
  return fn;
}
