import { findDoorCandidates } from "atomic-core";
import type { BspDungeonOutputs, DoorCandidate } from "atomic-core";

/**
 * atomic-core's findDoorCandidates() needs the pre-corridor-assignment regionId
 * data (corridor cells = 0), which isn't exposed after generate() — the regionId
 * texture already has unique corridor IDs baked in by then. Corridor entries are
 * documented as having IDs >= firstCorridorRegionId, so that boundary is used to
 * reconstruct an equivalent zeroed-corridor array from the live texture.
 */
export function findOpenDoorCandidates(outputs: BspDungeonOutputs): DoorCandidate[] {
  const { width: W, height: H, firstCorridorRegionId } = outputs;
  const regionData = outputs.textures.regionId.image.data as Uint8Array;
  const solidData = outputs.textures.solid.image.data as Uint8Array;
  const preAssignRegion = new Uint8Array(regionData.length);
  for (let i = 0; i < regionData.length; i++) {
    const id = regionData[i]!;
    preAssignRegion[i] = id >= firstCorridorRegionId ? 0 : id;
  }
  return findDoorCandidates(preAssignRegion, solidData, W, H);
}
