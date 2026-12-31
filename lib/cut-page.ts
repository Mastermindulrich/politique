/**
 * The first page of a visit (the app opening, a shared link) cut half way by the network.
 *
 * The browser keeps what arrived and says nothing: no error, no "loaded", and the grey outlines
 * stay for ever, on buttons that may not answer yet (seen on 2026-12-30 with half a page). Later
 * screens are mended by lib/cut-answers.ts; here there may be no app yet to do it, so this small
 * script runs first, written into the page. When nothing more has arrived for STILL ms while the
 * page is unfinished, it is opened again: as soon as the phone is online and in someone's hands,
 * TIMES times at most, and never under words being typed.
 */
export const STILL = 8000;
export const TIMES = 3;

export const cutPage = `(function(){var d=document,K='pq-cut-page',n='',t=Date.now();
function broken(){var m=d.querySelector('main'),i,l;if(!m)return true;l=d.querySelectorAll('[aria-busy="true"],.skeleton');for(i=0;i<l.length;i++)if(l[i].getClientRects().length&&!l[i].closest('.tab-shots,.edge-layer'))return true;
l=m.querySelectorAll('a,button');for(i=0;i<l.length;i++)if(Object.keys(l[i]).some(function(k){return k.indexOf('__react')===0}))return false;return l.length>0}
var id=setInterval(function(){try{if(d.readyState!=='loading')return clearInterval(id);
var c=d.scripts.length+'/'+d.getElementsByTagName('div').length;if(c!==n){n=c;t=Date.now();return}
if(Date.now()-t<${STILL}||navigator.onLine===false||d.visibilityState!=='visible'||!broken())return;
var a=d.activeElement;if(a&&a.value)return;
var s=(sessionStorage.getItem(K)||'0/0').split('/'),k=Date.now()-s[1]<3e5?+s[0]:0;clearInterval(id);if(k>=${TIMES})return;
sessionStorage.setItem(K,(k+1)+'/'+Date.now());location.reload()}catch(e){clearInterval(id)}},1000)})()`;
