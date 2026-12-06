import numpy as np, json, matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.colors import LinearSegmentedColormap, BoundaryNorm, Normalize
import os; S = os.environ["TF_WORK"]
OUT="/Volumes/D/yu314-coder.github.io/assets/img/trackformer13/"
f=np.load(S+"/run/forecast.npz"); r=np.load(S+"/run/rain.npz")
c=json.load(open("/Volumes/D/yu314-coder.github.io/assets/typhoon-tracker/model/coastline.json"))
clat=np.array([np.nan if v is None else v for v in c['lat']],float); clon=np.array([np.nan if v is None else v for v in c['lon']],float)
print('coast',len(clat),np.nanmin(clon),np.nanmax(clon),np.nanmin(clat),np.nanmax(clat),int(np.isnan(clat).sum()))
i=list(f['lead_hours']).index(48)
def coast(ax, glob):
    j=(np.abs(np.diff(clon,prepend=clon[0]))>4)|(np.abs(np.diff(clat,prepend=clat[0]))>4)
    lo=np.insert(clon,np.where(j)[0],np.nan); la=np.insert(clat,np.where(j)[0],np.nan)
    for off in ((0,360) if glob else (0,)):
        ax.plot(lo+off,la,color='#e8ecf8',lw=.6 if glob else .9,alpha=.7)
def save(name, data, extent, cmap, norm, glob, w, h, alpha=None):
    fig=plt.figure(figsize=(w/100,h/100),dpi=100); ax=fig.add_axes([0,0,1,1]); ax.set_axis_off()
    ax.imshow(data,extent=extent,cmap=cmap,norm=norm,interpolation='bicubic',aspect='auto',origin='upper')
    coast(ax,glob); ax.set_xlim(extent[0],extent[1]); ax.set_ylim(extent[2],extent[3])
    fig.savefig(S+'/'+name+'.png',transparent=True,dpi=100); plt.close(fig)
    import subprocess; subprocess.run(['cwebp','-quiet','-q','88',S+'/'+name+'.png','-o',OUT+name+'.webp'],check=True)
def cm(stops): return LinearSegmentedColormap.from_list('c',stops,256)
def css(cmapobj, n=9): return 'linear-gradient(90deg,'+','.join(matplotlib.colors.to_hex(cmapobj(k/(n-1))) for k in range(n))+')'
G={}
# global slp, lon starts 40E, lat 90..-90
lon=f['longitude_global']; lat=f['latitude_global']; print('glob',lon[:2],lon[-1],lat[:2],lat[-1])
slp=f['slp_hpa'][i]; slp=np.concatenate([slp,slp[:,:1]],1)
c1=cm(['#0b3d91','#2f6fd6','#7fb2ff','#1b2030','#e0a45a','#f2c98a','#fff1d6']); 
c1=cm([(0,'#123a8c'),(.25,'#3d7be0'),(.5,'#9cc2ff'),(.56,'#d9e6ff'),(.75,'#f0b56a'),(1,'#c75b1e')])
save('map_slp',slp,[40,400,-90,90],c1,Normalize(972,1044),True,1200,600); G['slp']=css(c1)
lon1=f['longitude_ground']; lat1=f['latitude_ground']; print('ground',lon1[:2],lon1[-1],lat1[:2],lat1[-1])
w=np.hypot(f['u10_ms'][i],f['v10_ms'][i]); w=np.concatenate([w,w[:,:1]],1)
c2=cm(['#0d1020','#1d2b5e','#2b59b8','#39a0d8','#7fe0c8','#f6f0a8'])
save('map_wind',w,[40,400,-90,90],c2,Normalize(0,20),True,1200,600); G['wind']=css(c2)
t=f['fine_t2m_c'][i]; print('fine',f['latitude_fine'][[0,-1]],f['longitude_fine'][[0,-1]], t.min(), t.max())
c3=cm(['#2a2f8f','#3f6fd8','#7fc0ee','#d8eef0','#f6e39a','#f0a050','#d8452f','#8f1220'])
save('map_t2m',t,[100,180,0,60],c3,Normalize(-32,32),False,960,720); G['t2m']=css(c3)
L=list(r['lead_hours']); idx=[L.index(h) for h in (30,36,42,48)]; rain=r['expected_mm'][idx].sum(0); print('rain',r['latitude'][[0,-1]],r['longitude'][[0,-1]],rain.max())
lev=[1,2,5,10,20,40,80]; cols=['#16305e','#1f4f9c','#2f7fd6','#49b6e6','#8fe6d8','#f4f0a0']
from matplotlib.colors import ListedColormap
c4=ListedColormap(cols); c4.set_under((0,0,0,0)); c4.set_over('#ffffff')
fig=plt.figure(figsize=(9.6,7.2),dpi=100); ax=fig.add_axes([0,0,1,1]); ax.set_axis_off(); ax.add_patch(plt.Rectangle((100,0),80,60,color='#0d1020'))
la=r['latitude']; lo=r['longitude']
ax.contourf(lo,la,rain,levels=lev,colors=cols,extend='max'); coast(ax,False); ax.set_xlim(100,180); ax.set_ylim(0,60)
fig.savefig(S+'/map_rain.png',transparent=True,dpi=100); plt.close(fig)
import subprocess; subprocess.run(['cwebp','-quiet','-q','88',S+'/map_rain.png','-o',OUT+'map_rain.webp'],check=True)
G['rain']=cols; json.dump(G,open(S+'/map_css.json','w')); print(G)
