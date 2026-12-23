p='docs/sounds.md';s=open(p).read()
for a,b in [
("220 Hz (`surround` in `dsp.ts`) while every low stays mono, so the mix surrounds\nthe player","220 Hz (`surround` in `dsp.ts`), and the score's air above 4 kHz a second time\n(`AIR_WIDTH` in `music.ts`), while every low stays mono, so the mix surrounds\nthe player"),
("| `smash` | `tow-smash` | -9.5 dB |","| `smash` | `tow-smash` | -12 dB |"),
("lands) | -12.5 dB |","lands) | -16 dB |"),
("5 dB down) | -10 dB |","5 dB down) | -12 dB |"),
("| `shot` | `shot` | -21 dB |","| `shot` | `shot` | -22 dB |"),
("**The order is judged with","The `smash`, `delivery` and `break` levels go with hot layer gains (`SMASH_LAYERS`\nand its neighbours), so a rung's level alone does not say how loud it lands.\n\n**The order is judged with"),
("reading","reading") if False else ("rings as a note on it. A smash adds","rings as a note on it. A blow is a spike, not a block: distortion squares off\nwhatever envelope went into it, so each driven layer is shaped again after it\n(`blow` in `sfx.ts`), full for 35-50 ms and then falling. A break is 6 dB down\nabout 150 ms after its peak, which leaves its rubble room to be heard. A smash adds"),
("roll, so it is the longest sound","roll, which starts 140 ms in as the blow lets go of the ceiling, so it is the longest sound"),
("a towed rock (0.5), other","a towed rock (0.32 on a slack line, up to 0.74 as the line pulls or the cargo swings: `setTowLoad` holds the hardest recent load and lets it ease over about 2 s, so the band heaves with the haul), a contour rail carrying the hull (0.36), other"),
("damage 0.95, a towed smash 1) hold","damage 0.95, a towed smash 1; and flying itself: a hard bank 0.32, a near pass 0.28, the engine catching 0.26, a contour lock 0.4) hold"),
("climb with the cable's pull (`towTension` in `shared/physics/towSpring.ts`, full at a Hauler's hardest steady pull)","climb with the cable's pull (`towTension` in `shared/physics/towSpring.ts`, full when a Hauler strains against a mooring, on a curve where an ordinary steady haul, about 4% of the line's cap, still sounds a third loaded)"),
]:
    assert s.count(a)==1,(s.count(a),a[:60]); s=s.replace(a,b)
open(p,'w').write(s)
