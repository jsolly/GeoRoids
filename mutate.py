import sys
case=sys.argv[1]
def sub(f,a,b):
    s=open(f).read(); assert a in s,(f,a); open(f,'w').write(s.replace(a,b,1))
B='tests/helpers/browser.ts'; J='tests/game/joining.test.ts'; M='src/input/movementLock.ts'
route=lambda body: sub(B,"  await context.route('**/_vercel/speed-insights/script.js'","  await context.route('**/hero-meshes*.bin', async (route) => { %s });\n  await context.route('**/_vercel/speed-insights/script.js'"%body)
late="console.debug('LATE'); await new Promise((d) => setTimeout(d, 4000)); await route.continue();"
if case=='late': route(late)
elif case=='latenowait': route(late); sub(J,"    await titleShipDrawn(pilot.page);\n",""); sub(J,"  titleShipDrawn,\n","")
elif case=='never': route("await route.abort();")
elif case=='release':
    sub(M,"export function updateMovementLock(): void {","let landed = false;\nexport function updateMovementLock(): void {\n  landed ||= document.body.dataset['launch'] === 'landed';")
    sub(M,"|| isLaunchHoldOn())) {","|| (isLaunchHoldOn() && !landed))) {")
elif case=='nevertake': sub(M,"    setLaunchHold(false);\n","    if (Date.now() < 0) setLaunchHold(false);\n")
elif case!='base': raise SystemExit('unknown')
