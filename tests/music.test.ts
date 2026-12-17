import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { resolveUrl, fetchLyrics } from "../src/lib/client";
import { mapDiscovery, publicStream } from "../src/lib/discovery";
import { discoveryUrl, storefront } from "../src/lib/discoveryRequest";
import { mapJoox, mapKugou, mapKugouResults, mapNetease, parseKuwoPayload } from "../src/lib/providers";
import { originalQuery, primaryArtist, queryVariants, rankResults, samePerformerVersion, sameRecording } from "../src/lib/rank";
import { parseLrc } from "../src/lib/lyrics";
import { candidatesOf, recordAvailability, truncatedAudio } from "../src/lib/playback";
import { additionalCandidates, matchChartTrack, searchMusic } from "../src/lib/search";
import type { SourceId, Track } from "../src/lib/types";

function song(source: SourceId, overrides: Partial<Track> = {}): Track {
  return {
    key: source + ":1", source, sid: "1", full: !["qq", "itunes", "deezer"].includes(source),
    title: "十年", artist: "陈奕迅", duration: 205, srcRank: 0, ...overrides,
  };
}

test("繁简重复不产生自备源，发行目录永不进入播放候选", () => {
  const a = song("netease");
  const r = rankResults([a, a, song("kugou"), song("itunes", { artist: "陳奕迅" })], "十年");
  assert.equal(r.tracks.length, 1);
  assert.equal(r.tracks[0].original, true);
  assert.deepEqual(r.tracks[0].alts?.map((x) => x.source), ["kugou"]);
  assert.equal(r.catalog[0].playable, true);
  assert.equal(r.catalog[0].full, false);
});

test("只有发行记录时保留原唱候选，不能把标记给翻唱", () => {
  const r = rankResults([song("qq"), song("itunes"), song("joox", {artist: "其他人"})], "十年");
  assert.equal(r.catalog[0].original, true);
  assert.equal(r.catalog[0].playable, false);
  assert.equal(r.tracks[0].original, false);
});

test("用户搜索了现场、翻唱或伴奏也不能将其标成原唱", () => {
  for (const suffix of ["Live", "伴奏", "弦乐版", "原唱：某人", "Cover", "翻唱"]) {
    const title = "十年 (" + suffix + ")";
    const result = rankResults([song("qq", {title}), song("kuwo", {title})], title);
    assert.equal(result.tracks[0].original, false);
    assert.ok(!sameRecording(song("itunes"), song("kuwo", {title})));
  }
});

test("单一音源、单独歌手关键词或并列同名作品不推断原唱", () => {
  const a = song("joox");
  assert.ok(!rankResults([a, a], "十年 陈奕迅").tracks[0].original);
  assert.ok(!rankResults([a, song("qq")], "陈奕迅").tracks[0].original);
  const other = {artist: "其他人", key: "qq:2"};
  const r = rankResults([a, song("qq"), song("qq", other), song("kugou", {...other, key:"kugou:3"})], "十年");
  assert.ok(!r.tracks.some((t) => t.original));
});

test("录音匹配核对时长、合唱、同名歌手和不同版本", () => {
  const t = song("itunes");
  for (const x of [{duration: 185}, {artist: "陈奕迅, 王菲"}, {artist: "陈奕迅乐队"}, {title: "十年 (国语版)"}]) {
    assert.ok(!sameRecording(t, song("kuwo", x)));
  }
  assert.equal(primaryArtist("Taylor Swift"), "Taylor Swift");
  assert.equal(primaryArtist("张惠妹 & 合唱团"), "张惠妹");
  assert.equal(originalQuery(song("netease", {title: "十年（原唱：陈奕迅）"})), "十年 陈奕迅");
});

test("选择地区并完整编码查询，不改动日文假名", async () => {
  assert.equal(storefront("晴天"), "tw");
  assert.equal(storefront("BTS 방탄소년단"), "kr");
  assert.equal(storefront("Hello"), "us");
  assert.equal(storefront("夜に駆ける"), "jp");
  assert.deepEqual(await queryVariants("夜に駆ける"), ["夜に駆ける"]);
  assert.equal(new URL(discoveryUrl("qq", "A&B #1")).searchParams.get("w"), "A&B #1");
  assert.throws(() => discoveryUrl("unknown", "hello"));
});

test("付费、下架和明确不可播放的音源被过滤", () => {
  assert.equal(mapJoox({id:"1", name:"歌", is_playable:false}), null);
  assert.equal(mapNetease({id:1, name:"歌", fee:1}), null);
  assert.ok(mapNetease({id:1, name:"歌", fee:8}));
  assert.equal(mapKugou({FileHash:"a", SongName:"歌", Price:0, Privilege:10}), null);
  assert.deepEqual(parseKuwoPayload("{'PAY':'1','MUSICRID':'MUSIC_3','SONGNAME':'歌'}"), []);
});

test("公开录音只选有时长的公开曲目，保留来源和授权", () => {
  const row = { id:"2", private:"0", title:"Test", duration:"150", stream_url:"https://hearthis.app/a/b/listen/?s=1" };
  assert.equal(mapDiscovery("hearthis","Test",[row, {...row,private:"1"}, {...row,stream_url:"bad"}]).length,1);
  assert.throws(() => publicStream("commons", "https://example.org/test.ogg"));
  const r = mapDiscovery("commons", "Test", { query:{ pages:[{
    pageid:5, title:"File:Test.ogg", videoinfo:[{url:"https://upload.wikimedia.org/wikipedia/commons/a/b/test.ogg",
      duration:120, extmetadata:{Artist:{value:"<b>Artist</b>"},LicenseShortName:{value:"CC BY 4.0"}}}],
  }]}});
  assert.equal(r[0].artist,"Artist");
  assert.equal(r[0].license,"CC BY 4.0");
  assert.ok(r[0].pageUrl?.includes("curid=5"));
});

test("慢平台独立补齐，并发复用请求，失败平台可重试", async (ctx) => {
  let calls = 0;
  ctx.mock.method(globalThis,"fetch", async (url: string) => {
    calls++;
    if (url.includes("deezer")) throw new Error("offline");
    if (url.includes("jamendo")) {
      await delay(120);
      return Response.json({results:[{id:"abc",name:"Fast",artist_name:"Singer",duration:123}]});
    }
    return Response.json({data:[{id:"1",title:"Fast",duration:150},{id:"2",title:"Fast",duration:25}]});
  });
  const sources: SourceId[] = ["audius","jamendo","deezer"];
  const progress: number[] = [];
  const [r] = await Promise.all([
    searchMusic("Fast", {sources,onProgress:(s) => progress.push(s.tracks.length)}),
    searchMusic("Fast", {sources}),
  ]);
  assert.equal(calls,3);
  assert.deepEqual(progress,[1,2]);
  assert.deepEqual(r.failed,["deezer"]);
  await searchMusic("Fast",{sources});
  assert.equal(calls,4);
});

test("取消的搜索不得再更新界面", async (ctx) => {
  ctx.mock.method(globalThis,"fetch", async () => Response.json({data:[]}));
  const ctl = new AbortController();
  const result = searchMusic("Cancelled", {sources:["audius"], signal:ctl.signal, onProgress:() => assert.fail()});
  ctl.abort();
  await result;
});

test("目录一致时按歌手补搜，只收同一录音", async (ctx) => {
  ctx.mock.method(globalThis,"fetch", async (url: string) => {
    const u = new URL(url);
    if (u.searchParams.get("source")==="qq") return Response.json({data:{song:{list:[
      {songname:"Light",songmid:"a",singer:[{name:"Singer"}],interval:170},
    ]}}});
    if (u.searchParams.get("source")==="itunes") return Response.json({results:[
      {trackName:"Light",trackId:3,artistName:"Singer",trackTimeMillis:170000},
    ]});
    return Response.json({items:u.searchParams.get("q")==="Light Singer" ? [
      {id:1,name:"Light",fee:0,ar:[{name:"Singer"}],dt:171000},
      {id:2,name:"Light",fee:0,ar:[{name:"Other"}],dt:171000},
    ] : []});
  });
  const result = await searchMusic("Light", {sources:["qq","itunes","netease"]});
  assert.deepEqual(result.tracks.map((t) => t.artist),["Singer"]);
  assert.ok(result.tracks[0].original);
});

test("榜单不得因搜不到而播放第一首或同名翻唱", async (ctx) => {
  ctx.mock.method(globalThis,"fetch",async () => Response.json({items:[
    {id:2,name:"其他歌",fee:0,ar:[{name:"陈奕迅"}]},
    {id:3,name:"十年",fee:0,ar:[{name:"其他人"}]},
  ]}));
  const track = song("itunes");
  assert.equal(await matchChartTrack(track,["netease"],new AbortController().signal),track);
});

test("试听不污染完整歌词，模糊匹配拒绝同名异唱", async (ctx) => {
  ctx.mock.method(globalThis,"fetch",async (url: string) => Response.json(url.includes("/search") ? [
    {trackName:"十年",artistName:"其他人",plainLyrics:"wrong"},
    {trackName:"十年",artistName:"陈奕迅",plainLyrics:"right"},
  ] : {}));
  assert.equal(await fetchLyrics(song("itunes")),null);
  const result = await fetchLyrics(song("kuwo"));
  assert.equal(result?.lines[0].text,"right");
});

test("设置升级保留旧开关，播放进度不反复写队列，重试恢复播放意图", async () => {
  let writes = 0;
  const settings = { version: 0, state: {
    knownSources: ["joox","netease","kugou","kuwo","bili","audius","jamendo"], sources: ["netease"],
  }};
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (name: string) => name === "trace-settings" ? JSON.stringify(settings) : null,
    setItem: (name: string) => { if (name === "trace-player") writes++; },
    removeItem: () => {},
  }});
  const { useSettings } = await import("../src/store/settings");
  assert.ok(!useSettings.getState().sources.includes("joox"));
  assert.ok(useSettings.getState().sources.includes("commons"));
  assert.ok(useSettings.getState().sources.includes("qq"));

  const { usePlayer } = await import("../src/store/player");
  const player = usePlayer.getState();
  const t = song("netease");
  player.playList([t,song("kugou")]);
  player.setVolume(0);
  player.toggleMute();
  assert.equal(usePlayer.getState().volume, 0.25);
  assert.equal(usePlayer.getState().muted, false);
  const before = writes;
  for (let i = 0; i < 100; i++) usePlayer.setState({currentTime:i});
  assert.equal(writes,before);
  player.reportFail({track:t,message:"failed",triedIndex:0,candidates:[t]});
  assert.equal(usePlayer.getState().playing,false);
  player.reload("kugou");
  assert.equal(usePlayer.getState().playing,true);
  assert.equal(usePlayer.getState().retrySource,"kugou");
  player.seekTo(112);
  player.next();
  assert.equal(usePlayer.getState().seekTarget,null);
  assert.equal(usePlayer.getState().retrySource,undefined);
  player.clearQueue();
  assert.equal(usePlayer.getState().index,-1);
  assert.equal(usePlayer.getState().playing,false);
  assert.equal(usePlayer.getState().fail,null);
});

test("折叠专辑按条检查，受限原唱仅作证据，HQ 受限时使用免费标准档", () => {
  const row = { FileHash: "paid", SongName: "十年", SingerName: "陈奕迅", Price: 200,
    Privilege: 10, IsOriginal: 1, MixSongID: "76", Duration: 205, PublishDate: "2003-04-15" };
  const free = { ...row, FileHash: "free", Price: 0, Privilege: 0, HQPrice: 0, HQPrivilege: 10, HQFileHash: "restricted" };
  const tracks = mapKugouResults([{ ...row, Grp: [row, free, free] }]);
  const results = rankResults([...tracks, song("qq")], "十年");
  assert.equal(results.tracks.length,1);
  assert.equal(results.tracks[0].original,true);
  assert.equal(results.tracks[0].releaseYear,2003);
  assert.deepEqual(candidatesOf(results.tracks[0]).map((t) => t.sid),["free"]);
  assert.ok(!JSON.stringify(results).includes("paid"));
  assert.equal(rankResults(mapKugouResults([row]),"十年").tracks.length,0);
});

test("网易云下架和无播放权限曲目即使标为免费也不能取流", () => {
  for (const privilege of [{ st:-200, pl:0 },{st:0,pl:0}]) {
    assert.equal(mapNetease({id:10,name:"十年",fee:0,privilege}),null);
  }
});

test("中文译名、影视出处和豪华版专辑的录音可匹配，现场和 Demo 不合并", () => {
  const t = song("qq",{title:"夜に駆ける (向夜晚奔去)",artist:"YOASOBI (ヨアソビ)"});
  assert.ok(sameRecording(t,song("itunes",{title:"夜に駆ける",artist:"YOASOBI"})));
  assert.ok(sameRecording(song("netease",{title:"泡沫",artist:"G.E.M.邓紫棋",album:"Best (Deluxe Version)"}),
    song("itunes",{title:"泡沫 (电影《某某》主题曲)",artist:"邓紫棋"})));
  assert.ok(!sameRecording(song("qq"),song("kuwo",{title:"十年 (Demo)"})));
});

test("短试听、被截断的长录音和目录地址不能作为完整音源", () => {
  assert.ok(truncatedAudio(250,30));
  assert.ok(truncatedAudio(320,90));
  assert.ok(!truncatedAudio(201,199));
  assert.equal(candidatesOf(song("itunes")).length,0);
  assert.equal(candidatesOf(song("qq",{full:true})).length,0);
});

test("连续失败时调整顺序，手选平台优先，超时后恢复", () => {
  const t = song("netease",{alts:[song("kugou")]});
  recordAvailability(t,false,100);
  recordAvailability(t,false,101);
  assert.equal(candidatesOf(t,undefined,200)[0].source,"kugou");
  assert.equal(candidatesOf(t,"netease",200)[0].source,"netease");
  assert.equal(candidatesOf(t,undefined,400000)[0].source,"netease");
  recordAvailability(t,true);
});

test("旧收藏失败后补搜，排除已试地址、同名异唱和明显时长偏差", async (ctx) => {
  const make = (id:number,artist:string,seconds:number) => ({id, name:"测试补查",fee:8,dt:seconds*1000,ar:[{name:artist}]});
  ctx.mock.method(globalThis,"fetch",async () => Response.json({items:[
    make(1,"陈奕迅",205),make(2,"陈奕迅",203),make(3,"其他人",205),make(4,"陈奕迅",222),
  ]}));
  const t = song("netease",{title:"测试补查"});
  const extra = await additionalCandidates(t,["netease"],[t],new AbortController().signal);
  assert.deepEqual(extra.map((c) => c.sid),["2"]);
});

test("歌词支持十分秒、百分秒、毫秒与整首校时", () => {
  const result = parseLrc("[00:01.5][00:02.25][00:03.125]测试\n[offset:100]");
  assert.deepEqual(result.lines.map((x) => x.time),[1.4,2.15,3.025]);
});

test("同歌手筛选保留现场版，禁止自动替换或混入相似艺名", () => {
  const lead = song("qq");
  const live = song("kugou", { title: "十年 (Live)", artist: "陳奕迅" });
  assert.equal(samePerformerVersion(lead, live), true);
  assert.equal(sameRecording(lead, live), false);
  assert.equal(samePerformerVersion(lead, { ...live, artist: "陈奕迅歌迷" }), false);
  assert.equal(samePerformerVersion(lead, { ...live, rough: true }), false);
});

test("JOOX 的短试听地址在交给音频元素前就要排除", async (ctx) => {
  ctx.mock.method(globalThis, "fetch", async () => Response.json({duration: 58, urls: ["https://example.org/test"]}));
  await assert.rejects(resolveUrl("joox", "123", undefined, 269), /试听/);
});

import { recordingId } from "../src/lib/recordings";
import { fingerprint, similarity } from "../src/lib/fingerprint";
import { cloudTracks, isCloudAudio } from "../src/lib/cloud";

test("录音标识跨平台一致，区分歌手、现场与时长", () => {
  const id = recordingId(song("netease"));
  assert.equal(id, recordingId(song("kugou")));
  for (const change of [{artist:"其他人"}, {title:"十年 (Live)"}, {duration:215}])
    assert.notEqual(id, recordingId(song("kugou", change)));
  assert.deepEqual(candidatesOf(song("joox")), []);
});

test("频谱片段可对齐且拒绝静音", () => {
  const pcm = Float32Array.from({length:128000}, (_,i)=>Math.sin(i*(0.1+Math.floor(i/800)%17*0.03)));
  const ref = fingerprint(pcm.slice(8000,112000).map(x=>x*0.5));
  assert.ok(similarity(ref,fingerprint(pcm))>0.78);
  assert.equal(similarity(ref,new Float32Array(ref.length)),0);
});

test("云端仅允许目录内固定录音", () => {
  const tracks = cloudTracks("莫扎特");
  assert.ok(tracks.length >= 2);
  for (const t of tracks) {
    const url = t.alts![0].sid;
    assert.ok(isCloudAudio(url));
    assert.ok(!isCloudAudio(url+"?url=https://example.org"));
  }
});

import { matchingSamples } from "../src/lib/references";

test("发行试听按歌手、版本和时长过滤，保留第二段试听且不参与播放", () => {
  const sample = "https://cdnt-preview.dzcdn.net/api/1/";
  const rows = mapDiscovery("deezer", "十年", { data: [
    {}, {}, { title: "十年 (DJ版)" }, { artist: { name: "其他人" } },
    { duration: 100 }, { preview: "https://cdnt-preview.dzcdn.net.invalid/api/1/test" },
    { preview: sample + 0 },
  ].map((changes,i)=>({id:i+1,title:"十年",artist:{name:"陈奕迅"},duration:205,preview:sample+i,...changes})) });
  assert.equal(rows.length,7);
  assert.equal(rows[5].sample,undefined);
  assert.deepEqual(matchingSamples(song("bili",{rough:true}),rows),[sample+0,sample+1]);
  assert.deepEqual(rows.flatMap(t=>candidatesOf(t)),[]);
  assert.deepEqual(matchingSamples(song("bili",{title:"十年 (Live)"}),rows),[]);
});

import { archiveFile, archiveRows } from "../src/lib/archive";

test("开放目录隔离同名上传，拒绝非公开、合集及外部地址", () => {
  const metadata={identifier:"test-1",title:"十年",creator:"陈奕迅",licenseurl:"https://creativecommons.org/licenses/by/4.0/"};
  const tracks=archiveRows({response:{docs:[metadata,{...metadata,identifier:"../bad"},{...metadata,licenseurl:""}]}});
  assert.equal(tracks.length,1);
  assert.equal(sameRecording(tracks[0],song("netease")),false);
  const file={name:"Test 1.mp3",size:"1234567",length:"03:42",source:"original"};
  assert.equal(archiveFile("test-1",{metadata,files:[file]}),"https://archive.org/download/test-1/Test%201.mp3");
  for(const files of [[file,file],[{...file,length:"06:00:00"}],[{...file,private:"true"}],[{...file,name:"../1.mp3"}],[{...file,source:"derivative"}]])
    assert.throws(()=>archiveFile("test-1",{metadata,files}));
  assert.throws(()=>archiveFile("test-1",{metadata:{...metadata,licenseurl:""},files:[file]}));
});
