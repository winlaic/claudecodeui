import fs from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

for (const scenario of [{width:1440,height:900,theme:'light'},{width:820,height:1180,theme:'light'},{width:390,height:844,theme:'light'},{width:820,height:1180,theme:'dark'}]) {
  const viewport = {width:scenario.width,height:scenario.height};
  test(`project creation uses one glass form with filtered folders and leads the sidebar at ${viewport.width}px in ${scenario.theme}`, async ({ page, context, request }) => {
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
    if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
    expect(account.success).toBe(true);
    await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
    await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
    await page.emulateMedia({colorScheme:scenario.theme === 'dark' ? 'dark' : 'light'});
    await page.setViewportSize(viewport);
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.route('**/api/projects', async route => {
      const response = await route.fetch();
      const projects = await response.json();
      await route.fulfill({ json: [...projects, ...Array.from({ length: 35 }, (_, index) => ({
        projectId: `view-fixture-${index}`, displayName: `A existing ${index}`, fullPath: `/workspace/existing-${index}`, sessions: [], sessionMeta: { total: 0, hasMore: false },
      }))] });
    });
    const {root} = JSON.parse(fs.readFileSync(path.resolve('tmp/codex-e2e/current.json'), 'utf8'));
    const projectName = `zz-created-${viewport.width}-${scenario.theme}`;
    const selectedPath = path.join(root, projectName);
    await page.route('**/api/file-tree/browse-filesystem*', route => route.fulfill({json:{ path:root,suggestions:[
      {name:'Alpha selected workspace',path:selectedPath},{name:'Beta workspace',path:path.join(root,'beta')},
    ]}}));
    const errors: string[] = [];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto('/session/e2e-main',{waitUntil:'domcontentloaded'});
    if(viewport.width<768) await page.getByRole('button',{name:'Open menu',exact:true}).click();
    const projectViewport = page.locator('.scroll-overlay-scrollbar');
    await projectViewport.locator('.sticky').last().waitFor();
    await projectViewport.evaluate(element => { element.scrollTop = element.scrollHeight; });
    expect(await projectViewport.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    await page.getByRole('button',{name:'Create new project',exact:true}).click();
    const main=page.getByRole('dialog',{name:'Create New Project',exact:true});
    await expect(main).toBeVisible();
    await expect(main.getByRole('button',{name:'Next',exact:true})).toHaveCount(0);
    await expect(main.getByRole('button',{name:'Create Project',exact:true})).toBeVisible();
    const browseButton = main.getByRole('button',{name:'Browse folders',exact:true});
    const browseMaterial = await browseButton.evaluate(element => ({height:element.getBoundingClientRect().height, background:getComputedStyle(element).backgroundColor}));
    const fields = await main.locator('#project-workspace-path, #project-github-url').evaluateAll(elements => elements.map(element => ({
      height:element.getBoundingClientRect().height, background:getComputedStyle(element).backgroundColor,
    })));
    expect(fields).toHaveLength(2);
    for (const field of fields) {
      expect(field.height).toBe(40);
      expect(field.height).toBe(browseMaterial.height);
      expect(field.background).toBe(browseMaterial.background);
      expect(field.background).toMatch(/^rgb\(/);
    }
    console.log(JSON.stringify({event:'project-creation-fields',theme:scenario.theme,viewport,fields,browseMaterial}));
    await main.getByRole('button',{name:'Browse folders',exact:true}).click();
    const folders=page.getByRole('dialog',{name:'Select Folder',exact:true});
    await expect(folders).toBeVisible();
    await folders.getByRole('searchbox').fill('aLPha');
    await expect(folders.getByRole('button',{name:'Beta workspace',exact:true})).toHaveCount(0);
    await expect(folders.getByRole('button',{name:'Alpha selected workspace',exact:true})).toBeVisible();
    for(const panel of [main,folders]) {
      const material=await panel.evaluate(element=>{const style=getComputedStyle(element);const rect=element.getBoundingClientRect();return {background:style.backgroundColor,blur:style.backdropFilter,left:rect.left,top:rect.top,right:rect.right,bottom:rect.bottom};});
      expect(Number(material.background.match(/,\s*([\d.]+)\)$/)?.[1]??1)).toBeLessThan(1);
      expect(material.background).toContain(scenario.theme === 'dark' ? '23, 31, 48' : '255, 255, 255');
      expect(material.blur).toContain('blur(24px)');
      expect(material.left).toBeGreaterThanOrEqual(0);
      expect(material.right).toBeLessThanOrEqual(viewport.width);
      expect(material.top).toBeGreaterThanOrEqual(0);
      expect(material.bottom).toBeLessThanOrEqual(viewport.height);
      console.log(JSON.stringify({event:'project-creation-glass',viewport,material}));
    }
    await folders.getByRole('button',{name:'Select Alpha selected workspace',exact:true}).click();
    await expect(folders).toHaveCount(0);
    await expect(main.getByRole('textbox',{name:'Workspace Path',exact:true})).toHaveValue(selectedPath);
    await main.getByRole('button',{name:'Create Project',exact:true}).click();
    await expect(main).toHaveCount(0);
    const projectButton=projectViewport.locator('.sticky').filter({hasText:projectName}).first();
    await expect(projectButton).toBeVisible();
    await expect(page.getByRole('button',{name:'New Session',exact:true}).last()).toBeVisible();
    const projectOrder=await projectViewport.locator('.sticky').allTextContents();
    expect(projectOrder[0]).toContain(projectName);
    console.log(JSON.stringify({event:'created-project-scroll',viewport,top:await projectViewport.evaluate(element=>element.scrollTop)}));
    await expect.poll(()=>projectViewport.evaluate(element=>element.scrollTop)).toBe(0);
    const refresh=page.getByRole('button',{name:/Refresh projects and sessions/}).first();
    await refresh.click();
    await expect.poll(()=>projectViewport.locator('.sticky').first().textContent()).toContain(projectName);
    expect(errors).toEqual([]);
    await page.unrouteAll({behavior:'wait'});
  });
}
