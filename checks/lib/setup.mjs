import { makeWorld } from './world.mjs';

export default async function setup() {
  const world = await makeWorld();
  return () => world.stop();
}
