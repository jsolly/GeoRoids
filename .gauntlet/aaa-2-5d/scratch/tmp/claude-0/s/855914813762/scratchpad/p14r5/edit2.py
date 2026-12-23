exec(open('/tmp/claude-0/s/855914813762/scratchpad/p14r5/edit1.py').read().split("sub('shared/meteors.ts'")[0])
sub('src/rendering/hud/hudFx.ts',[("const FLY_MS = 440;\n","const FLY_MS = 440;\n/** From this share of its way the figure melts into the counter's star. */\nconst POUR_FROM = 0.86;\n")])
sub('src/rendering/hud/hudModel.ts',[("import { formatRange, HUD_INK }","import { formatClock, formatRange, HUD_INK }")])
sub('src/rendering/hud/pilotPanel.ts',[("""Where on the pilot panel rewards land: the credits counter (top right) and the middle of the ore
 * bar, in HUD units, with""","""Where on the pilot panel rewards land: the star of the credits counter (top right), so nothing
 * lands on the digits, and the middle of the ore bar, in HUD units, with"""),
("""export function pilotPanelAnchors(
  rect: HudRect,
""","""export function pilotPanelAnchors(
  ctx: CanvasRenderingContext2D,
  rect: HudRect,
  /** The balance the counter shows now. */
  points: number,
"""),
("""  out.points.x = rect.x + rect.width - m.pad - m.namePx * 1.6;
""","""  ctx.font = valueFont(m.namePx, 700);
  out.points.x =
    rect.x +
    rect.width -
    m.pad -
    ctx.measureText(formatPoints(points)).width -
    m.namePx * STAR_GAP;
"""),
("pointsRight - pointsWidth - m.namePx * 0.62","pointsRight - pointsWidth - m.namePx * STAR_GAP"),
("interface PanelMetrics {","/** The star's centre stands this far left of the balance, in shares of its type size. */\nconst STAR_GAP = 0.62;\n\ninterface PanelMetrics {")])
sub('src/rendering/hud/hud.ts',[
("import { drawEventLine, drawToast } from","import { drawEventLine, drawToast, placeEventLine } from"),
("""    layout.controls
  );
""","""    layout.controls
  );
  const event = model.events[0];
  // On a phone the call before a crash has the band to itself: the storm's clock can wait.
  const eventShown = layout.compact ? 1 - called : 1;
  const eventRect =
    event && eventShown > 0 ? placeEventLine(ctx, layout, event, layout.compact ? 0 : alertDrop) : null;
  if (eventRect) {
    panels.push(eventRect);
  }
"""),
("""  covers.push(pilotRect, objectiveRect, rosterRect, ...layout.lowerCover);
""","""  // Not the build order: it stands aside for a ship under it (`ObjectiveCard`).
  covers.push(pilotRect, rosterRect, ...layout.lowerCover);
  if (model.pilot.downed) {
    panels.push(layout.rescue);
    covers.push(layout.rescue);
  }
"""),
("""    drawEventLine(ctx, layout, model.events[0], motion.eventIn(now), alertDrop, now);
""","""    if (event && eventRect) {
      drawEventLine(ctx, layout, event, motion.eventIn(now), eventRect, eventShown, now);
    }
"""),
("""        viewport: hudViewport,
        compact: layout.compact,
      },
      players,""","""        viewport: hudViewport,
        covers,
        compact: layout.compact,
      },
      players,"""),
("pilotPanelAnchors(pilotRect, layout.compact, anchors);","pilotPanelAnchors(ctx, pilotRect, motion.points(), layout.compact, anchors);")])
