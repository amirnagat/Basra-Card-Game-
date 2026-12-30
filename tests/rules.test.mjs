import * as G from "../src/engine.js";
const {PHASE,MODE}=G; const bad={}; const B=(k,x)=>{bad[k]??=[0,x];bad[k][0]++};
let decks=[],wins={player:0,cpu:0},moves=0,peekDeals=0,maxTable=0,ties=0;
const freeze=g=>{Object.freeze(g.deck);Object.freeze(g.playerHand);Object.freeze(g.cpuHand);Object.freeze(g.tableCards);return Object.freeze(g)};
for(let n=0;n<5000;n++){let g=freeze(G.initGame(MODE.VS_CPU)),d=1,guard=0;
 while(g.phase!==PHASE.GAME_END&&guard++<3000){const P=g.phase===PHASE.PLAYER_TURN;const h=P?g.playerHand:g.cpuHand;if(!h.length){B('stuck: empty hand on turn');break}
  const c=P?(n%2?h[Math.floor(Math.random()*h.length)]:G.cpuMove({...g,cpuHand:g.playerHand,playerHand:g.cpuHand},'normal')):G.cpuMove({...g,playerHand:new Proxy(g.playerHand,{get(t,k){if(k!=='length')B('computer looked at the opponent hand',String(k));return t[k]}})},G.LEVELS[n%3]);
  if(!h.includes(c))B('cpu chose foreign card');
  let q;try{q=G.applyMove(g,c.id,P)}catch(e){B('throw '+e.message);break}
  moves++;maxTable=Math.max(maxTable,q.tableCards.length);
  const fx=q._pendingFX,t=g.tableCards,cap=fx.captured;
  // independent basra/koma oracle
  const face=x=>['J','Q','K'].includes(x.rank); let exp=false;
  if(cap.length===t.length&&t.length){ if(G.isJack(c))exp=false; else if(G.is7Diamonds(c))exp=(t.length===1&&face(t[0]))||(t.every(x=>!face(x)&&!G.is7Diamonds(x))&&t.reduce((a,x)=>a+G.cardValue(x),0)<=10); else exp=!t.every(x=>G.isJack(x)||G.is7Diamonds(x)); }
  if(fx.didBasra!==G.isBasraMove(c,t))B('isBasraMove differs from the rules',[c.id,t.map(x=>x.id)]);
  if(exp!==fx.didBasra)B('basra mismatch',[c.id,t.map(x=>x.id)]);
  const all=fx.newDeck||q.phase===PHASE.GAME_END?null:[...q.deck,...q.playerHand,...q.cpuHand,...q.tableCards,...q.playerCaptured,...q.cpuCaptured];
  if(all&&(all.length!==52||new Set(all.map(x=>x.id)).size!==52))B('cards lost/duplicated',all.length);
  if(fx.newDeck){d++;const a=[...q.deck,...q.playerHand,...q.cpuHand,...q.tableCards];if(a.length!==52||q.playerHand.length!==4||q.cpuHand.length!==4)B('bad redeal',a.length);if(fx.tieBreak)ties++;if(Math.max(q.playerScore,q.cpuScore)>=52&&q.playerScore!==q.cpuScore)B('continued after win')}
  for(const [sc,T,b] of [[q.playerScore,q.playerTotals,q.playerBasras],[q.cpuScore,q.cpuTotals,q.cpuBasras]]){if(b*10+T.aces+T.jacks+T.twoSpades*2+T.tenDiamonds*3+T.mostCards*6!==sc)B('score != breakdown')}
  g=freeze(q)}
 if(guard>=3000)B('endless');const w=G.matchWinner(g.playerScore,g.cpuScore);if(!w)B('ended without winner');else wins[w]++;decks.push(d)}
// asked-for examples
const k=x=>({rank:x.slice(0,-1),suit:x.slice(-1),id:x});const ex=(c,...t)=>(G.bestCapture(k(c),t.map(k))||[]).length+'/'+t.length;
console.log({moves,maxTable,ties,wins,avgDecks:decks.reduce((a,b)=>a+b)/decks.length,bad});
console.log('10 on 5,5,10',ex('10♠','5♠','5♥','10♦'),'| 5 on A,4,5',ex('5♠','A♠','4♥','5♦'),'| Q on 10,2',ex('Q♠','10♠','2♥'),'| Q on 9,3',ex('Q♠','9♠','3♥'),'| 6 on 3333',ex('6♠','3♠','3♥','3♦','3♣'));
for(const [c,...t] of [['Q♠','Q♥'],['K♠','K♥'],['Q♠','Q♥','Q♦'],['Q♠','Q♥','5♦'],['J♠','Q♥'],['J♠','J♥'],['7♦','Q♥']]){const g=G.initGame(MODE.VS_CPU);const st={...g,tableCards:t.map(k),playerHand:[k(c),k('2♣')]};const q=G.applyMove(st,c,true);console.log(c,'on',t.join(','),'-> basra',q._pendingFX.didBasra,'score',q.playerScore)}
