const {chromium}=require('playwright');
const [a,b]=process.argv.slice(2).map(Number);const FPS=30;
(async()=>{const br=await chromium.launch();const p=await br.newPage({viewport:{width:1920,height:1080}});
p.on('pageerror',e=>console.log('ERR',e.message));
await p.goto('file://'+__dirname+'/film.html');await p.waitForTimeout(2000);
for(let f=a;f<b;f++){await p.evaluate(t=>render(t),f/FPS);await p.screenshot({path:`frames/f${String(f).padStart(5,'0')}.jpg`,type:'jpeg',quality:93});}
await br.close();console.log('done',a,b)})();
