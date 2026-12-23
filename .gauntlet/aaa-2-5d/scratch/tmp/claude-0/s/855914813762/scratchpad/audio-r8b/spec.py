import sys,numpy as np,json
import matplotlib; matplotlib.use('Agg'); import matplotlib.pyplot as plt
from mix import load
from scipy import signal
fs=sys.argv[2:];fig,ax=plt.subplots(len(fs)*2,1,figsize=(16,4.2*len(fs)),gridspec_kw={'height_ratios':[3,1]*len(fs)})
for i,f in enumerate(fs):
    m=load(f).mean(1);F,T,Z=signal.spectrogram(m,48000,nperseg=2048,noverlap=1536)
    ax[2*i].pcolormesh(T,F,10*np.log10(Z+1e-12),vmin=-95,vmax=-35,cmap='magma');ax[2*i].set_yscale('log');ax[2*i].set_ylim(40,16000);ax[2*i].set_title(f)
    n=len(m)//480;e=np.abs(m[:n*480].reshape(-1,480)).max(1);ax[2*i+1].fill_between(np.arange(n)/100,-e,e);ax[2*i+1].set_ylim(-.8,.8);ax[2*i+1].set_xlim(0,n/100)
plt.tight_layout();plt.savefig(sys.argv[1],dpi=55)
