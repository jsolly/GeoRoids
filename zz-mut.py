import subprocess,sys,re
R=__import__('os').getcwd()+'/'
C='server/core/ContactCombat.ts'; P='server/core/RockPasts.ts'; A='server/core/AsteroidManager.ts'
M=[
('cap',C,'now + PLAYER_MOTION.poseLeadFrames,','1e12,'),
('floor',C,'Math.max(now - Math.ceil(behind), tick ?? now)','tick ?? now'),
('row course',P,'if (row && began <= tick + NEWS_TICKS)','if (false)'),
('began row',P,'if (row && began <= tick + NEWS_TICKS)','if (row)'),
('began past',P,'past.frame >= tick - NEWS_TICKS && began <= tick + NEWS_TICKS','past.frame >= tick - NEWS_TICKS'),
('past heard',P,'past.frame >= tick - NEWS_TICKS && began <= tick + NEWS_TICKS','began <= tick + NEWS_TICKS'),
('until',P,'began = past.until','began = past.frame'),
('meeting cap',C,'meeting.from + 2 * Math.max(meeting.rockSpeed, rockSpeed)','1e9'),
('meeting rockspeed',C,'meeting.from + 2 * Math.max(meeting.rockSpeed, rockSpeed)','meeting.from + 2 * rockSpeed'),
('kick renews',C,'if (running && kicked <= running.kicked)','if (running)'),
('from cruise1',C,'from: Math.max(running.from, came.cruise)','from: running.from'),
('from cruise2',C,'Math.max(Math.hypot(came.velocity.x, came.velocity.y), came.cruise)','Math.hypot(came.velocity.x, came.velocity.y)'),
('rammed kept',C,'rammed: running?.rammed ?? false','rammed: false'),
('fragsize',C,'rock.fragment ? fragmentSizeAt(rock.fragment, tick) : rock.size','rock.size'),
('turn note',A,'      this.pasts.note(rock, landed);\n',''),
('taken',A,'  public taken(rock: AsteroidData): void {\n    this.pasts.note(rock);','  public taken(_rock: AsteroidData): void {'),
('break note',A,'      this.pasts.note(asteroid);\n',''),
('taken tool','server/core/ToolFlightManager.ts','this.inputs.rocks.taken(rock);',''),
('taken boost','server/core/ShipAbilityManager.ts','this.inputs.rocks.taken(ignited);',''),
('anchored blast','server/core/LaserCombat.ts','        rockIsAnchored(asteroid) ||\n',''),
('ram rewind cap',C,'Math.min(SHIP_CONTACT.MAX_REWIND_TICKS, now - tick)','now - tick'),
('none',P,'began = past.until','began = past.until'),
('cand left',C,'const left = bounced\n','const left = bounced && commit\n'),
]
only=[sys.argv[1].replace('x',' ')]
for n,f,a,b in M:
    if only and n not in only: continue
    s=open(R+f).read()
    if a not in s: print(n,'NO MATCH',flush=True); continue
    open(R+f,'w').write(s.replace(a,b,1))
    try:
        o=subprocess.run(['timeout','1500','npx','vitest','run','--config','config/testing/vitest.ts','zz-fuzz'],cwd=R,env={**__import__('os').environ,'TEST_SUITE':'server'},capture_output=True,text=True).stdout
    finally: open(R+f,'w').write(s)
    print(re.sub(r'\x1b\[[0-9;]*m','','\n'.join(x for x in o.split('\n') if x.startswith('FUZZ') or 'motion_command_rejected' in x)));print('==',n,re.findall(r'Tests .*',o),*[x[:170] for x in re.findall(r'× .*',o)],sep='\n   ',flush=True)
