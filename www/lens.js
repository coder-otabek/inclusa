/* Bosh sahifa va kirish ekrani foni: suyuq shisha linza (WebGL). ASISTA kirish ekrani effektidan moslashtirilgan.
   Fonda kasb va ko‘nikma nomlari; linza sekin aylanadi, shaklini almashtiradi, kursor/barmoq ortidan suzadi. */
window.InclusaLens=(function(){
let cv=null,gl=null,on=false,raf=0,paint=null;
const WORDS=["Figma","Python","UI/UX","SMM","Tarjima","Excel","Kopiraytlik","Frontend","Canva","QA test","Video montaj","Ingliz tili","Grafik dizayn","Data tahlil","WordPress","Texnik yordam","Illustrator","Motion","Virtual assistent","Online dars"];
function quiet(){const d=document.documentElement;return matchMedia("(prefers-reduced-motion:reduce)").matches||d.dataset.motion==="off"||d.dataset.contrast==="high"}
function css(v){return getComputedStyle(document.documentElement).getPropertyValue(v).trim()}
function init(){
  cv=document.createElement("canvas");cv.className="lens-bg";cv.setAttribute("aria-hidden","true");document.body.prepend(cv);
  gl=cv.getContext("webgl",{antialias:true,premultipliedAlpha:false});if(!gl){cv.remove();cv=null;return false}
  const VS="attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}";
  const FS="precision highp float;uniform sampler2D T;uniform vec2 R,M,V;uniform float S,A,B,K,time;"+
  "float sc(float i,vec2 p){if(i<.5)return length(p)-1.;if(i<1.5){p*=1.3;float k=1.7320508;p.x=abs(p.x)-1.;p.y+=1./k;if(p.x+k*p.y>0.)p=vec2(p.x-k*p.y,-k*p.x-p.y)/2.;p.x-=clamp(p.x,-2.,0.);return -length(p)*sign(p.y)/1.3;}"+
  "if(i<2.5){vec2 q=abs(p)-vec2(.74);return length(max(q,0.))+min(max(q.x,q.y),0.)-.22;}vec3 k=vec3(-.866025,.5,.57735);p=abs(p);p-=2.*min(dot(k.xy,p),0.)*k.xy;p-=vec2(clamp(p.x,-k.z*.9,k.z*.9),.9);return length(p)*sign(p.y)-.08;}"+
  "float D(vec2 p){float c=cos(time*.5),s=sin(time*.5);p=mat2(c,-s,s,c)*p;p+=.035*vec2(sin(p.y*4.+time*2.),cos(p.x*4.+time*2.3));return mix(sc(A,p),sc(B,p),K);}"+
  "void main(){vec2 uv=gl_FragCoord.xy/R;vec2 p=(gl_FragCoord.xy-M)/S;p.x/=1.+abs(V.x)*.9;p.y/=1.+abs(V.y)*.9;float d=D(p);float e=.012;"+
  "vec2 g=vec2(D(p+vec2(e,0.))-D(p-vec2(e,0.)),D(p+vec2(0.,e))-D(p-vec2(0.,e)));vec2 n=normalize(g+1e-6);float edge=pow(1.-smoothstep(0.,.8,-d),1.6);"+
  "vec2 q=p*.55-n*edge*.88;vec2 base=M/R;vec2 sp=vec2(S/R.x,S/R.y);vec2 o=q*sp;float ab=.05*edge;vec3 col;"+
  "col.r=texture2D(T,base+o*(1.+ab)).r;col.g=texture2D(T,base+o).g;col.b=texture2D(T,base+o*(1.-ab)).b;col=mix(col,col*.8,edge*.5);"+
  "vec2 L=normalize(vec2(-.6,.8));col+=vec3(pow(max(dot(n,L),0.),6.)*edge*.55+pow(max(dot(n,-L),0.),10.)*edge*.15);col+=pow(edge,3.)*.16;"+
  "vec3 bg=texture2D(T,uv).rgb;bg*=1.-(1.-smoothstep(-.1,.9,D(p+vec2(-.12,.18))))*.14;gl_FragColor=vec4(mix(bg,col,1.-smoothstep(-.015,.015,d)),1.);}";
  function sh(t,s){const o=gl.createShader(t);gl.shaderSource(o,s);gl.compileShader(o);return o}
  const pr=gl.createProgram();gl.attachShader(pr,sh(gl.VERTEX_SHADER,VS));gl.attachShader(pr,sh(gl.FRAGMENT_SHADER,FS));gl.linkProgram(pr);
  if(!gl.getProgramParameter(pr,gl.LINK_STATUS)){cv.remove();cv=null;return false}gl.useProgram(pr);
  const bf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,bf);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
  const al=gl.getAttribLocation(pr,"a");gl.enableVertexAttribArray(al);gl.vertexAttribPointer(al,2,gl.FLOAT,false,0,0);
  const U={};"T R M V S A B K time".split(" ").forEach(k=>U[k]=gl.getUniformLocation(pr,k));
  const tx=gl.createTexture(),tc=document.createElement("canvas");let W=1,H=1,dpr=1;
  paint=function(){dpr=Math.min(devicePixelRatio||1,2);const cw=innerWidth,ch=innerHeight;W=cv.width=Math.round(cw*dpr);H=cv.height=Math.round(ch*dpr);tc.width=W;tc.height=H;
    const c=tc.getContext("2d"),bg=css("--bg")||"#040A17",cols=[css("--blue-text"),css("--green"),css("--warn"),css("--text")];
    c.fillStyle=bg;c.fillRect(0,0,W,H);c.textAlign="center";c.textBaseline="middle";
    const g=Math.max(150,Math.min(260,innerWidth/5))*dpr;let i=0;
    for(let y=g*.5;y<H+g;y+=g*.62){for(let x=((y/g)%2?g*.5:0);x<W+g;x+=g){const w=WORDS[i%WORDS.length],col=cols[i%cols.length];i+=7;
      c.save();c.translate(x,y);c.rotate(((i%5)-2)*.05);c.globalAlpha=.16;c.fillStyle=col;c.font="700 "+(26+((i*13)%16))*dpr+"px Caveat, cursive";c.fillText(w,0,0);c.restore()}}
    gl.viewport(0,0,W,H);gl.bindTexture(gl.TEXTURE_2D,tx);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,tc);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE)};
  let tg=[innerWidth*.7,innerHeight*.4],ps=tg.slice(),ve=[0,0],a=0,b=1,t=1,lastM=performance.now(),lastP=0;
  const pt=e=>{if(e.pointerType==="mouse"){tg=[e.clientX,e.clientY];lastP=performance.now()}};
  addEventListener("pointermove",pt,{passive:true});addEventListener("resize",()=>on&&paint());
  matchMedia("(prefers-color-scheme:dark)").addEventListener("change",()=>setTimeout(()=>on&&paint(),50));
  new MutationObserver(()=>{if(quiet())stop();else if(on)requestAnimationFrame(paint)}).observe(document.documentElement,{attributes:true,attributeFilter:["data-theme","data-contrast","data-motion"]});
  window.__lensFrame=function frame(now){if(!on)return;
    if(now-lastP>3000){const k=now/1000;tg=[innerWidth*(.5+.38*Math.cos(k*.35)),innerHeight*(.5+.32*Math.sin(k*.5))]}
    const nx=ps[0]+(tg[0]-ps[0])*.1,ny=ps[1]+(tg[1]-ps[1])*.1;ve[0]+=((nx-ps[0])/40-ve[0])*.2;ve[1]+=((ny-ps[1])/40-ve[1])*.2;ps=[nx,ny];
    if(now-lastM>2600){a=b;b=(b+1)%4;t=0;lastM=now}if(t<1)t=Math.min(1,t+.03);const k=t*t*(3-2*t);
    gl.uniform1i(U.T,0);gl.uniform2f(U.R,W,H);gl.uniform2f(U.M,ps[0]*dpr,H-ps[1]*dpr);gl.uniform2f(U.V,Math.max(-1,Math.min(1,ve[0]))*.5,Math.max(-1,Math.min(1,-ve[1]))*.5);
    gl.uniform1f(U.S,Math.min(W,H)*(innerWidth<640?.2:.16));gl.uniform1f(U.A,a);gl.uniform1f(U.B,b);gl.uniform1f(U.K,k);gl.uniform1f(U.time,now/1000);gl.drawArrays(gl.TRIANGLE_STRIP,0,4);raf=requestAnimationFrame(frame)};
  return true}
function start(){if(on||quiet())return;if(!cv&&!init())return;on=true;document.documentElement.classList.add("lens-on");
  (document.fonts&&document.fonts.load?document.fonts.load("700 30px Caveat"):Promise.resolve()).catch(()=>{}).then(()=>{if(!on)return;paint();cancelAnimationFrame(raf);raf=requestAnimationFrame(window.__lensFrame)})}
function stop(){on=false;cancelAnimationFrame(raf);document.documentElement.classList.remove("lens-on")}
return{start,stop};
})();
