import { fingerprint, similarity } from "./fingerprint";
self.onmessage = ({data}: MessageEvent<[Float32Array, Float32Array]>) => {
  const full = fingerprint(data[1]);
  let score = 0;
  // 试听的起点常常落在两个分析帧之间，按 2.5ms 步进对齐参照片段。
  for (let shift=0;shift<160 && score<0.88;shift+=20) {
    score=Math.max(score,similarity(fingerprint(data[0].subarray(shift)),full));
  }
  self.postMessage(score);
};
