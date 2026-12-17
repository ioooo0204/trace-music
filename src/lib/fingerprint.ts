// 8 kHz 单声道，每 20 ms 取一次短时频谱。只比较相对变化，降低音量差异的影响。
const bands = 48;
const windowSize = 512;
const weights = Float32Array.from({length:windowSize}, (_,i) => 0.5 - 0.5*Math.cos(2*Math.PI*i/windowSize));
const cos = Float32Array.from(weights, (_,i) => Math.cos(2*Math.PI*i/windowSize));
const sin = Float32Array.from(weights, (_,i) => -Math.sin(2*Math.PI*i/windowSize));
const reverse = Uint16Array.from(weights, (_,i) => parseInt(i.toString(2).padStart(9,"0").split("").reverse().join(""),2));

export function fingerprint(samples: Float32Array) {
  const count = Math.max(0, Math.floor((samples.length - windowSize) / 160));
  const data = new Float32Array(count * bands);
  const re = new Float32Array(windowSize), im = new Float32Array(windowSize);
  const mean = new Float64Array(bands);
  for (let f=0; f<count; f++) {
    im.fill(0);
    for (let j=0;j<windowSize;j++) re[reverse[j]]=samples[160*f+j]*weights[j];
    for (let half=1;half<windowSize;half*=2) {
      const step = windowSize/(2*half);
      for (let k=0;k<windowSize;k+=2*half) for (let j=0;j<half;j++) {
        const l=k+j, r=l+half, a=j*step;
        const x=re[r]*cos[a]-im[r]*sin[a], y=re[r]*sin[a]+im[r]*cos[a];
        re[r]=re[l]-x; im[r]=im[l]-y; re[l]+=x; im[l]+=y;
      }
    }
    let sum=0;
    for (let i=0;i<bands;i++) {
      let energy=0;
      for (let j=5+i*5;j<10+i*5;j++) energy+=Math.sqrt(re[j]*re[j]+im[j]*im[j]);
      sum+=data[f*bands+i]=Math.log(energy/(5*windowSize/2)+1e-5);
    }
    for (let i=0;i<bands;i++) mean[i]+=(data[f*bands+i]-=sum/bands)/count;
  }
  for (let k=0;k<data.length;k+=bands) {
    let power=0;
    for (let i=0;i<bands;i++) power+=(data[k+i]-=mean[i])**2;
    for (let i=0;i<bands;i++) data[k+i]/=Math.sqrt(power)+1e-4;
  }
  return data;
}

export function similarity(ref: Float32Array, full: Float32Array) {
  const n=ref.length/bands;
  if (n<600 || full.length>24000*bands || full.length<ref.length) return 0;
  let best=0, offset=0;
  for (let start=0; start<=full.length-ref.length; start+=bands) {
    let score=0, count=0;
    for (let j=100;j<n-100;j+=10) {
      const k=j*bands;
      for (let i=k;i<k+bands;i++) score+=ref[i]*full[start+i];
      count++;
    }
    if(score/count>best) { best=score/count; offset=start; }
  }
  // 粗定位后逐帧复核，避免固定抽样位置恰好落在鼓点上。
  let total=0;
  for(let i=100*bands;i<(n-100)*bands;i++) total+=ref[i]*full[offset+i];
  return total/(n-200);
}
