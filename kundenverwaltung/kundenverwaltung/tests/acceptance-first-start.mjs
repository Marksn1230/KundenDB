// Real browser, real private HTTP server and upload, simulated Docker and age.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdirSync, readFileSync} from 'node:fs';
import {chromium} from 'playwright';

const browser=await chromium.launch({headless:true,executablePath:process.env.TEST_CHROME_BINARY||(process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':undefined)});
mkdirSync('test-results',{recursive:true});
try {
  for(const mode of ['import','export','new']){
    const child=spawn(process.platform==='win32'?'python':'python3',['-IB','tests/fixtures/first-start-browser.py',mode],{stdio:['pipe','pipe','inherit'],windowsHide:true});
    const ended=once(child,'exit');
    const page=await browser.newPage({viewport:{width:1080,height:910}});
    const errors=[];
    page.on('response',response=>{if(response.status()>=400 && !response.url().endsWith('favicon.ico'))errors.push(new URL(response.url()).pathname+' '+response.status());});
    page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(11000);
    try {
      const [url]=await Promise.race([once(child.stdout,'data'),ended.then(()=>{throw Error('Assistent nicht gestartet');})]);
      await page.goto(url.toString().trim());
      const find=id=>page.locator('#'+id);
      const screen=async name=>{
        assert.ok(await page.evaluate(()=>document.body.scrollWidth<=window.innerWidth),name);
        await page.screenshot({path:'test-results/first-start-'+name+'.png',fullPage:true});
      };
      if(mode==='export'){
        await find('export').waitFor();
        const key=page.waitForEvent('download');
        await find('getKey').click();
        await find('savedKey').setInputFiles(await (await key).path());
        await find('stop').check();
        await find('maintenance').check();
        await screen('export');
        await find('save').click();
        await find('download').waitFor();
        const archive=page.waitForEvent('download');
        await find('downloadForm').locator('button').click();
        const downloaded=await archive;
        assert.equal(downloaded.suggestedFilename(),'kundenraum-test.tar.age');
        assert.equal(readFileSync(await downloaded.path(),'utf8'),'age-encryption.org/v1\nfixture');
      }else if(mode==='new'){
        await find('fresh').click();
        await page.locator('[name=domain]').fill('kunden.example.at');
        await page.locator('[name=email]').fill('admin@example.at');
        await page.locator('[name=username]').fill('mein.admin');
        await find('installForm').locator('input[type=checkbox]').check();
        await find('installForm').locator('button.primary').click();
        await find('show').click();
        await find('show').waitFor({state:'hidden'});
        assert.equal(await find('password').textContent(),'start-test');
      }else{
        await find('welcome').waitFor();
        assert.equal(new URL(page.url()).hash,'');
        await screen('welcome');
        await find('import').click();
        const file=Buffer.alloc(5*1024*1024);
        file.write('age-encryption.org/v1\n');
        await find('archive').setInputFiles({name:'fixture.tar.age',mimeType:'application/octet-stream',buffer:file});
        await find('fileForm').locator('button.primary').click();
        await find('credential').waitFor();
        await page.reload();
        await page.locator('[value=phrase]').check();
        await find('phrase').fill('test');
        await find('unlockForm').locator('button.primary').click();
        await find('preview').waitFor();
        assert.equal(await find('domain').textContent(),'kunden.example.at');
        await screen('preview');
        await page.setViewportSize({width:375,height:812});
        await screen('mobile');
        await find('trusted').check();
        await find('stopped').check();
        await find('confirmation').fill('wrong.example.at');
        await find('confirmForm').locator('button.primary').click();
        await find('error').waitFor();
        await find('confirmation').fill('kunden.example.at');
        await find('confirmForm').locator('button.primary').click();
        await find('done').waitFor();
        assert.equal(await find('open').getAttribute('href'),'https://kunden.example.at/');
      }
      assert.deepEqual(errors,[]);
      console.log('PASS Browser '+mode);
    }catch(error){
      console.error(errors,await page.locator('#error').textContent({timeout:1500}).catch(()=>''));
      throw error;
    }finally{
      await page.close();
      child.stdin.end();
      await ended;
    }
  }
}finally{await browser.close();}
