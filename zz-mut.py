import subprocess,sys,re
R=__import__('os').getcwd()+'/'
C='server/core/ContactCombat.ts'; P='server/core/RockPasts.ts'; A='server/core/AsteroidManager.ts'
M=[
('none',P,'began = past.frame','began = past.frame'),
('cap',C,'now + PLAYER_MOTION.poseLeadFrames,','now + 1000,'),
('floor',C,'Math.max(now - Math.ceil(behind), tick ?? now)','tick ?? now'),
('row course',P,'if (row && began <= tick + NEWS_TICKS)','if (false)'),
('began row',P,'if (row && began <= tick + NEWS_TICKS)','if (row)'),
('began past',P,'past.frame >= tick - NEWS_TICKS && began <= tick + NEWS_TICKS','past.frame >= tick - NEWS_TICKS'),
('past heard',P,'past.frame >= tick - NEWS_TICKS && began <= tick + NEWS_TICKS','began <= tick + NEWS_TICKS'),
('meeting cap',C,'from + 2 * rockSpeed','1e9'),
('meeting kept',C,'this.meetings.get(pair) ??','undefined ??'),
('turn note',A,'      this.pasts.note(rock, since);\n    }\n    if (!change','    }\n    if (!change'),
('touch note',A,'          this.pasts.note(rock);\n          asteroidBodyInto','          asteroidBodyInto'),
('break note',A,'      this.pasts.note(asteroid);\n',''),
('taken tool','server/core/ToolFlightManager.ts','this.inputs.rocks.taken(rock);',''),
('taken boost','server/core/ShipAbilityManager.ts','this.inputs.rocks.taken(ignited);',''),
('ram rewind cap',C,'Math.min(SHIP_CONTACT.MAX_REWIND_TICKS, now - tick)','now - tick'),
('settle note',A,'this.pasts.settled(asteroid, Math.sqrt(cameAtSq));',''),
('course then',P,'this.pasts.get(row.id)?.find((past) => tick < past.left) ?? this.current(row)','this.current(row)'),
('blow tick',C,', Math.min(tick, now));',');'),
('course cut',P,'earlier.left > past.left','false'),
('page past','src/network/prediction/rockMotion.ts','let pasts: readonly PastCourse[] = track.pasts;','let pasts: readonly PastCourse[] = NO_PASTS;'),
('page past cut','src/network/prediction/rockMotion.ts','        pasts = NO_PASTS;',''),
('page carry cap','src/network/prediction/rockMotion.ts','Math.min(SHIP_CONTACT.MAX_REWIND_TICKS, ago)','ago'),
('pair',C,'fastest === undefined ? first : fastest + adds','Math.max(fastest ?? 0, first)'),
('pair any',C,'fastest === undefined ? first : fastest + adds','first'),
('page clock','src/network/prediction/rockMotion.ts','let stale = remeasured','let stale = false'),
('early pose','server/core/PlayerMotionService.ts','contactSpeed !== undefined && !this.contacts.ran(tick)','contactSpeed === 77'),
('early queue','server/core/PlayerMotionService.ts','session && session.early.length > 0','session && session.early.length > 999'),
('kept',P,'NEWS_TICKS + LINK_HOLD_TICKS','NEWS_TICKS'),
]
k,only=sys.argv[1],[]
if 'of' in k and k[0].isdigit():
    k,n=map(int,k.split('of')); M=M[k::n]
else: only=[k.replace('x',' ')]
for n,f,a,b in M:
    if only and n not in only: continue
    s=open(R+f).read()
    if a not in s: print(n,'NO MATCH',flush=True); continue
    open(R+f,'w').write(s.replace(a,b,1))
    try:
        o=subprocess.run(['timeout','1500','npx','vitest','run','--config','config/testing/vitest.ts',*(['zz-fuzz'] if only else ['tests/server','--exclude','**/zz-*'])],cwd=R,env={**__import__('os').environ,'TEST_SUITE':'server'},capture_output=True,text=True).stdout
    finally: open(R+f,'w').write(s)
    print(re.sub(r'\x1b\[[0-9;]*m','','\n'.join(x for x in o.split('\n') if x.startswith('FUZZ') or 'motion_command_rejected' in x)));print('==',n,re.findall(r'Tests .*',o),*sorted({x[:260] for x in re.findall(r'FAIL .*',re.sub(r'\x1b\[[0-9;]*m','',o))}),*[x[:200] for x in re.findall(r'(?:AssertionError|Error): .*',re.sub(r'\x1b\[[0-9;]*m','',o))][:4],sep='\n   ',flush=True)
