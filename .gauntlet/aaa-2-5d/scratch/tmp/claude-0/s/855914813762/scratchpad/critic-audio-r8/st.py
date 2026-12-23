import sys,subprocess,re
for p in sys.argv[1:]:
    e=subprocess.run(['ffmpeg','-hide_banner','-i',p,'-af','ebur128','-f','null','-'],capture_output=True,text=True).stderr
    m=[float(x) for x in re.findall(r'M:\s*(-?[\d.]+)',e)]
    print(p.split('/')[0][:28],' '.join('%.0f'%v for v in m[4::4]))
