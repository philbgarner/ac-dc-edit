[Documentation index](../DOCUMENTATION.md)

## 2 Conventions and units

**Grid.** Cells are addressed by integer `(x, z)`, with `x` increasing east and `z` increasing south. Typed-array layers
are row-major: `index = z * width + x`. Levels range from 8×8 to 256×256 cells. A new project starts with one level of
the size chosen in the New project dialog (64×64 by default).

**Facing.** `Facing` is `0 | 1 | 2 | 3`, meaning north (−z), east (+x), south (+z) and west (−x). atomic-core represents
facing as a yaw in radians. The conversions are:

```ts
const facingToYaw = (f: Facing) => (-f * Math.PI) / 2;
const yawToFacing = (yaw: number) => ((Math.round(-yaw / (Math.PI / 2)) % 4) + 4) % 4;
// forward vector for a yaw, as used by atomic-core movement:
const fx = Math.round(-Math.sin(yaw)), fz = Math.round(-Math.cos(yaw));
```

**Heights.** Floor and ceiling heights are signed integer *steps* relative to the default. They correspond directly to
atomic-core's `SetCellOptions.floorHeightOffset` and `ceilingHeightOffset`. A positive floor step raises the floor. A
positive ceiling step *lowers* the ceiling, and a negative one raises it. The UI limits authored steps to
−64…64 (`MAX_HEIGHT_STEPS`), about 10 cells either way. A ceiling of −128 isn't a height: the cell is open to the sky.

**World units.** The editor renders with `TILE_SIZE = 3`, `CEILING_HEIGHT = 3` and `OFFSET_FACTOR = 1/6`, so one height
step is 0.5 world units. These values are embedded in the exported `rendererOptions`.

**Rooms.** Room ids are 1–255 so that they fit atomic-core's R8 `regionId` texture. Id 0 means no room, also called the
null room.
