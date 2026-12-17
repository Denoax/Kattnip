// Original offline illustration. World-space bases keep the CRT and its viewer
// together while the sky, hillside and foreground extend into taller windows.
export function paintRidge(canvas) {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  const d = Math.min(window.devicePixelRatio, 2, 2400 / Math.max(w,h));
  const width = Math.ceil(w*d), height = Math.ceil(h*d);
  if (canvas.width===width && canvas.height===height) return;
  canvas.width=width;
  canvas.height=height;
  const c=canvas.getContext("2d",{alpha:false});
  const scale=Math.min(height/700,Math.max(width/750,Math.min(height/1010,width/455)));
  const cx=Math.min(1,w/h), dx=(.5-cx*.037)*width, dy=.535*height;
  c.setTransform(scale,0,0,scale,dx-510*scale,dy-380*scale);
  const l=510-dx/scale,r=l+width/scale,b=380+(height-dy)/scale,t=b-height/scale;
  let seed=19723;
  function rand(){ seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296; }
  function ramp(g,colors){ colors.forEach((s,i)=>g.addColorStop(i/(colors.length-1),s));return g; }
  function gradient(x,y,X,Y,...colors){return ramp(c.createLinearGradient(x,y,X,Y),colors)}
  function fill(style,x,y,W,H){c.fillStyle=style;c.fillRect(x,y,W,H)}
  function dot(x,y,size,color){c.beginPath();c.arc(x,y,size,0,Math.PI*2);c.fillStyle=color;c.fill()}
  function path(points){
    c.beginPath();c.moveTo(points[0],points[1]);
    for(let i=2;i<points.length;i+=2)c.lineTo(points[i],points[i+1]);
  }
  function poly(color,...points){path(points);c.fillStyle=color;c.fill()}
  function line(color,weight,...points){path(points);c.strokeStyle=color;c.lineWidth=weight;c.stroke()}
  function oval(x,y,rx,ry,ink,tilt=0){
    c.beginPath();c.ellipse(x,y,rx,ry,tilt,0,Math.PI*2);c.fillStyle=ink;c.fill();
  }
  fill(gradient(0,t,0,440,"#3f6077","#63839a","#98a1a5"),l,t,r-l,b-t);
  // Faint high-altitude numerals are decoration, never part of the instruction.
  if(r>=965&&t<=37){
  c.save();c.translate(609,37);c.scale(.85,1);c.font="230px monospace";
  c.fillStyle=gradient(0,0,240,140,"#fff7de07","#fff4d841","#fff6ce1a");c.fillText("404",0,186);c.restore();
  }

  function cumulus(x,y,size){
    const color=ramp(c.createRadialGradient(x+.51*size,y-.45*size,size*.11,x,y,size*1.12),
      ["#ffedc8","#f6dcb2","#d1b796","#ada09100"]);
    dot(x,y,1.25*size,color);
    for(let i=0;i<90;i++){
      const a=rand()*Math.PI*2, dist=rand(), s=(.12+.25*rand())*size,
        X=x+Math.cos(a)*size*dist,Y=y+Math.sin(a)*size*dist;
      const warm=(X-x-(Y-y)*.52)/size;
      const shade=warm>0?"#ffecbf":"#d8bea1";
      const layer=ramp(c.createRadialGradient(X+s*.35,Y-s*.2,0,X,Y,s),[shade+"b0",shade+"80",shade+"00"]);
      dot(X,Y,s,layer);
      if(dist>.73){
        const rim=warm>.32?"#f9e1bd5f":warm>-.17?"#e6c8a84e":"#aa99864d";
        dot(X,Y,s*.66,rim);
        for(let j=0;j<18;j++){
          const u=rand()*6.28,v=rand()*.82;
          dot(X+s*v*Math.sin(u),Y+s*v*Math.cos(u),s*(.08+.19*rand()),rim);
        }
      }
    }
  }
  const lift=Math.max(0,-t*.47);
  for(let x=l-120;x<r+120;x+=89)cumulus(x,445+rand()*28,65+rand()*65);
  for(let y=340;y>52-lift;y-=58)cumulus(518+rand()*20,y,Math.max(40,94-(340-y)*.138));
  for(const puff of [[514,82-lift,36],[530,140-lift,51],[486,176-lift,36],[553,186-lift,34],[535,241-lift*.6,51],[573,284,56],[592,342,74],[645,350,64],[714,340,40],[729,389,44],[785,383,32]])cumulus(...puff);

  // Broken ochre on the hillside, with long cast shadows and fine grass.
  c.save();
  path([l,473,270,428,548,347,700,396,966,444,r+240,424,r+240,b,l,b]);c.clip();
  fill(gradient(0,350,0,633,"#a39260","#83774c","#554831","#221f1b"),l,340,r-l,b-330);
  for(let i=0;i<9400;i++){
    const x=l+rand()*(r-l),y=367+rand()*240;
    oval(x,y,rand()*23,rand()*4,Math.sin(x*.025+y*.053)+Math.sin(x*.01-y*.13)+rand()*1.25>1.66?"#d884522b":"#5c63351b",.035);
  }
  for(let i=0;i<26500;i++){
    const x=l+rand()*(r-l),y=368+rand()*266;
    line(rand()>.42?"#f9d68544":"#1715174d",.58,x,y,x+rand()*3,y-rand()*4);
  }
  poly("#251f25c4",l,300,690,355,372,447,l,534);
  c.restore();

  function brush(x,y,size){
    for(let i=0;i<290;i++){
      const a=rand()*6.28,f=Math.sqrt(rand()),X=x+Math.cos(a)*size*f,Y=y+Math.sin(a)*size*f*.71;
      const dark=Y-y>(X-x)*.23-size*.45;
      const ink=dark?"#272521":rand()<.21?"#635e40":"#3b392b";
      dot(X,Y,size*.13,ink);
      for(let j=0;j<18;j++)dot(X+(rand()-.5)*size*.31,Y+(rand()-.5)*size*.31,size*.027,ink+"b0");
    }
  }
  brush(254,376,104);brush(132,407,82);brush(310,358,68);
  function rock(x,y,s,k){
    c.save();c.translate(x,y);c.scale(s,k);
    poly("#28202580",-46,0,55,4,-98,33,-154,26);
    poly(gradient(21,-170,-39,13,"#544342","#292025","#362b26"),-54,-12,-54,-60,-83,-119,-72,-124,-95,-218,-76,-217,-47,-210,16,-158,56,-45,71,-6,0,4);
    poly("#251f24",-73,-207,-40,-159,-9,-78,8,-18,-31,-106);
    poly("#473739",-95,-218,-76,-217,-45,-167,-11,-81,-37,-113);
    poly(gradient(-50,-170,54,-87,"#f8d393","#c2945e","#825f48"),-62,-216,-29,-200,-17,-174,5,-153,22,-102,45,-51,56,-45,71,-6,33,-20,-3,-92,-18,-110,-35,-173);
    poly("#775343",-37,-172,-23,-151,0,-84,-16,-109);
    line("#ffdeb0",1.4,-76,-217,-60,-215,-29,-199,-17,-174,5,-153,22,-102,45,-51);
    for(let i=0;i<114;i++){
      const f=rand(),X=-72+f*94+rand()*25,Y=-210+f*185,sz=rand()*9;
      line(i%2?"#ffdf9d42":"#150f1a44",rand()*1.5,X,Y,X+sz,Y+sz*2.4);
    }
    c.restore();
  }
  rock(436,400,1.02,1.27);rock(377,409,1.14,1.13);rock(329,422,.52,.49);
  for(const v of [[656,389,.41,.17],[699,406,.42,.15],[729,410,.23,.11],[359,421,.35,.13],[408,448,.48,.16],[503,465,.31,.11],[239,456,.36,.15],[810,488,.22,.08],[588,514,.21,.056],[687,478,.19,.05],[412,557,.26,.11],[142,524,.17,.058]])rock(...v);

  for(const glow of [false,true]){
    c.lineWidth=1;
    c.strokeStyle=glow?"#efd6a0":"#42302a";
    for(const d of ["M507 421 C415 415 554 462 385 474 C314 478 385 421 396 465 S397 480 292 469",
      "M479 397 C471 435 440 453 352 446 C290 432 287 467 356 471 S483 488 436 455",
      "M513 413 C546 462 401 512 345 495 S280 485 320 479",
      "M564 396 C708 438 752 403 709 404 S651 431 556 438"]){
      if(!glow)c.translate(0,1);c.stroke(new Path2D(d));if(!glow)c.translate(0,-1);
    }
  }
  // Vintage CRT, cables, separate chassis and keys, all lit from upper right.
  poly("#241f24aa",457,389,563,418,375,459,303,444);
  poly("#4f443a",459,389,524,394,524,433,458,426);
  poly("#f8d69a",524,394,565,373,565,411,524,433);
  poly("#c4aa81",459,389,504,370,565,373,524,395);
  for(let i=0;i<4;i++)line("#513f31",1.5,529,398+i*4,561,382+i*4);
  line("#eee0c4",1.4,524,395,524,430);dot(559,406,2,"#ff9341");
  poly(gradient(452,330,518,349,"#4b4646","#726253"),461,304,523,306,523,392,463,384);
  poly("#e4c294",461,304,495,282,565,283,523,306);
  poly(gradient(526,330,561,344,"#c7a574","#f5dcae"),523,306,565,283,565,370,523,392);
  for(let i=0;i<14;i++){
    line("#302a2bb3",1,465+2*i,316,465+2*i,346);
    line("#7d624b94",1,470+3*i,302,498+3*i,285);
  }
  poly("#2b2a2c",528,312,561,293,561,356,528,374);
  poly(gradient(534,304,552,364,"#6d6660","#373638"),530,315,560,297,560,354,530,371);
  for(let i=0;i<18;i++)line("#e6ca9329",.6,531,315+3*i,559,299+3*i);
  line("#fff0bc",2,461,304,523,306,565,283,565,370,523,392,523,306);
  line("#826045",2,528,382,561,364);
  poly("#3e342e",533,436,567,415,608,419,570,447);
  poly("#efdaa8",534,432,567,413,607,416,569,443);
  for(let i=0;i<5;i++)line("#94795f",1,543+i*5,431+i*2,567+i*5,416+i*1.3);

  // Seated visitor at the keys.
  oval(596,443,34,5,"#211c20ab");
  line("#292226",9,603,436,588,427,577,441,571,442);
  oval(597,439,15,7,"#382724",-.15);
  poly("#8e3625",590,410,596,406,605,413,611,433,600,434,592,432);
  line("#cd5825",6,597,410,603,414,609,429);
  line("#a4462b",4,595,414,587,425,581,428);
  line("#d39868",2.4,581,427,577,427);
  dot(590,404,6.5,"#b37854");dot(592,400,7,"#382527");
  line("#ffbf72",1.5,590,393,596,395,599,400);
  line("#ffc976",1.3,600,408,605,412,611,427);
  brush(929,587,105);brush(870,584,57);brush(114,611,78);
  const base=Math.min(604,380+.3*height/scale);
  fill(gradient(0,base-92,0,base+22,"#201b1900","#211d1a94","#211c19"),l,base-92,r-l,b-base+92);
  // Fine paper grain, applied once per resize, independent of display scale.
  const p=c.getImageData(0,0,width,height);
  const end=Math.min(width*height,Math.ceil((base+30-380)*scale+dy)*width);
  for(let i=0;i<end*4;i+=4){
    const v=(rand()-.5)*Math.min(23,p.data[i+1]*.16);
    p.data[i]+=v;p.data[i+1]+=v;p.data[i+2]+=v;
  }
  c.putImageData(p,0,0);
}
