/*
 * Room model for the classroom digital twin.
 *
 * Coordinates are in metres. x runs across the room (left wall at 0), z runs from the front wall (z = 0, the wall with the
 * screen and the two doors) to the back wall (the wall with the windows), and y is height above the floor.
 *
 * Everything here is read from three photographs, not surveyed. Distances are estimates (a desk seats five people at about
 * 46 cm each, which fixes the desk length; the rest follows from the desk sizes and the aisles). Replace the numbers in
 * CFG with tape measurements and the whole twin, the seat list and the grid update together.
 */
(function (root) {
  const CFG = {
    width: 10.3, length: 13.0, height: 3.3,
    rows: 9, cols: 3, seatsPerDesk: 5,
    deskLen: 2.3, deskDepth: 0.5, deskTop: 0.76, deskThick: 0.04,
    benchDepth: 0.3, benchHeight: 0.45, benchGap: 0.05,
    rowPitch: 0.95, firstRowZ: 3.4,
    aisle: 1.0, sideMargin: 0.7,
    seatZoneRadius: 0.22,   // one phone belongs to a seat inside this circle on the desk (46 cm seat pitch, so 23 cm is the most that never overlaps)
    gridCell: 2.0,          // coarse reference grid (letters across, numbers along)
    fineGrid: 0.5,
    // Ceiling-mounted access points (planned, a quarter and three-quarters along each axis).
    apHeight: 3.22,
  };

  function buildRoom(cfg) {
    const c = Object.assign({}, CFG, cfg || {});
    const colX0 = [];
    for (let i = 0; i < c.cols; i++) colX0.push(c.sideMargin + i * (c.deskLen + c.aisle));
    const letters = "ABCDEFGHIJKL";
    const cellOf = (x, z) => {
      const ci = Math.min(Math.floor(x / c.gridCell), Math.ceil(c.width / c.gridCell) - 1);
      const ri = Math.min(Math.floor(z / c.gridCell), Math.ceil(c.length / c.gridCell) - 1);
      return letters[Math.max(0, ci)] + (Math.max(0, ri) + 1);
    };
    const desks = [];
    const seats = [];
    for (let r = 0; r < c.rows; r++) {
      const z = c.firstRowZ + r * c.rowPitch;           // centre line of the desk top
      for (let k = 0; k < c.cols; k++) {
        const x0 = colX0[k], x1 = x0 + c.deskLen;
        const id = `R${r + 1}-C${k + 1}`;
        desks.push({ id, row: r + 1, col: k + 1, x0, x1, z, zFront: z - c.deskDepth / 2, zBack: z + c.deskDepth / 2, top: c.deskTop });
        const pitch = c.deskLen / c.seatsPerDesk;
        for (let s = 0; s < c.seatsPerDesk; s++) {
          const x = x0 + (s + 0.5) * pitch;
          // The student sits on the bench behind the desk, facing the front wall.
          const bz = z + c.deskDepth / 2 + c.benchGap + c.benchDepth / 2;
          seats.push({
            id: `${id}-S${s + 1}`, desk: id, row: r + 1, col: k + 1, seat: s + 1,
            x, y: c.deskTop, z,                 // the phone zone centre, on the desk top in front of the student
            bench: { x, y: c.benchHeight, z: bz },
            cell: cellOf(x, z), radius: c.seatZoneRadius,
          });
        }
      }
    }
    const aps = [
      { id: "AP-1", x: c.width * 0.25, y: c.apHeight, z: c.length * 0.28 },
      { id: "AP-2", x: c.width * 0.75, y: c.apHeight, z: c.length * 0.28 },
      { id: "AP-3", x: c.width * 0.25, y: c.apHeight, z: c.length * 0.72 },
      { id: "AP-4", x: c.width * 0.75, y: c.apHeight, z: c.length * 0.72 },
    ].map((a) => Object.assign(a, { cell: cellOf(a.x, a.z), note: "planned position" }));
    // Features read from the photos.
    const features = {
      screen: { wall: "front", x: c.width / 2, y: 1.75, w: 1.6, h: 0.9 },
      doors: [{ wall: "front", x: c.width / 2 - 2.2, w: 1.1, h: 2.2 }, { wall: "front", x: c.width / 2 + 2.2, w: 1.1, h: 2.2 }],
      whiteboard: { wall: "left", z0: 0.7, z1: 4.6, y0: 0.9, y1: 2.3 },
      windows: [
        { wall: "back", x: c.width / 2 - 2.0, w: 1.3 }, { wall: "back", x: c.width / 2 + 2.0, w: 1.3 },
        { wall: "right", z: 7.0, w: 1.4 }, { wall: "right", z: 9.3, w: 1.4 }, { wall: "right", z: 11.6, w: 1.4 },
        { wall: "left", z: 11.8, w: 1.4 },
      ],
      projector: { x: c.width / 2, y: 2.95, z: 5.2 },
      hatch: { x: c.width / 2, z: 3.4 },
      ventBands: [{ x0: 1.1, x1: 2.7 }, { x0: c.width - 2.7, x1: c.width - 1.1 }],
      fans: [
        { x: c.width * 0.26, z: 2.4 }, { x: c.width * 0.74, z: 2.4 },
        { x: c.width * 0.26, z: 6.6 }, { x: c.width * 0.74, z: 6.6 },
        { x: c.width * 0.26, z: 10.8 }, { x: c.width * 0.74, z: 10.8 },
      ],
      speakers: [
        { x: 0.28, y: 2.55, z: 0.4 }, { x: c.width - 0.28, y: 2.55, z: 0.4 },
        { x: 0.12, y: 2.8, z: 6.6, wall: "left" }, { x: c.width - 0.12, y: 2.8, z: 6.6, wall: "right" },
      ],
      teacherTable: { x: c.width / 2 - 1.6, z: 1.35, w: 1.5, d: 0.7, h: 0.78 },
      teacherChair: { x: 1.1, z: 2.1 },
      bin: { x: c.width - 0.5, z: 1.0 },
    };
    const cells = [];
    for (let i = 0; i < Math.ceil(c.width / c.gridCell); i++)
      for (let j = 0; j < Math.ceil(c.length / c.gridCell); j++) cells.push(letters[i] + (j + 1));
    const meta = {
      seats: seats.length, desks: desks.length, rows: c.rows, columns: c.cols, seatsPerDesk: c.seatsPerDesk,
      floorArea: +(c.width * c.length).toFixed(1),
      seatsPerSquareMetre: +(seats.length / (c.width * c.length)).toFixed(2),
    };
    return { cfg: c, desks, seats, aps, features, cells, colX0, cellOf, meta };
  }

  function nearestSeat(room, x, z) {
    let best = null, bd = Infinity;
    for (const s of room.seats) { const d = Math.hypot(x - s.x, z - s.z); if (d < bd) { bd = d; best = s; } }
    return { seat: best, distance: bd };
  }

  const api = { CFG, buildRoom, nearestSeat };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.RoomModel = api;
})(typeof window !== "undefined" ? window : globalThis);
