import { chooseEvidenceEntry, openInspectorTab } from './workbench-navigation';
/** Production Electron bundles + fixed native CLI. Only the OS picker and reply timing are controlled. */
import { _electron as electron } from 'playwright';
import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { observeReportIpc, hold, waitHeld, release } from '../tests/report-ipc-timing';
import { makeStructuredFixtures } from './lc10-structured-fixtures';

assert(process.env.MAILUO_LC_CLI, 'Set MAILUO_LC_CLI to the fixed LovelyCarve CLI');
const f = await makeStructuredFixtures('desktop');
console.log(f.root);
const env = { ...process.env, MAILUO_DATA_ROOT: f.workspace } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
delete env.MAILUO_DEV_URL;
const app = await electron.launch({
  args: [resolve('.'), `--user-data-dir=${join(f.root, 'profile')}`],
  env,
});
const page = await app.firstWindow();
const pageErrors: string[] = [];
page.on('pageerror', (error) => pageErrors.push(error.message));
try {
  await page.getByRole('heading', { name: '未打开案件' }).waitFor();
  await app.evaluate(({ dialog }, evidencePath) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [evidencePath],
    })) as typeof dialog.showOpenDialog;
  }, f.source);
  await page.getByRole('button', { name: '创建案件', exact: true }).first().click();
  await page.getByLabel('案件名称').fill('LC10 结构化预览 · 合成检材');
  await page.locator('form').getByRole('button', { name: '创建案件', exact: true }).click();
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await chooseEvidenceEntry(page, '打开原生检材');
  await page.getByRole('button', { name: '登记检材', exact: true }).click();
  const cell = (name: string) =>
    page.locator('.files-page').getByRole('cell', { name, exact: true });
  await cell('文件夹').first().click();
  await cell('sample.elf').waitFor();
  const inspector = page.locator('.inspector-pane');
  const panel = inspector.getByRole('region', { name: '结构化预览', exact: true });
  const read = panel.getByRole('button', { name: '读取结构', exact: true });
  const zipList = panel.getByRole('region', { name: 'ZIP 成员列表', exact: true });
  const content = panel.getByRole('region', { name: 'ZIP 成员内容', exact: true });
  async function select(name: string) {
    await cell(name).click();
    await inspector.locator('.preview-title-row strong').getByText(name, { exact: true }).waitFor();
  }
  async function preview(name: string, expected: string | RegExp, operation: string) {
    await select(name);
    assert.equal(await panel.getByLabel('解析格式').inputValue(), operation);
    await read.click();
    await panel.getByText(expected, { exact: true }).first().waitFor();
    const locating = panel.getByRole('region', { name: '来源定位', exact: true }).last();
    await locating.getByText('仅逻辑定位', { exact: true }).waitFor();
    assert((await locating.innerText()).includes(name));
  }
  await select('sample.elf');
  // Drive the new entry with the keyboard; the format picker has a native label.
  const structured = inspector.getByRole('tab', { name: '结构化', exact: true });
  await structured.focus();
  await page.keyboard.press('Enter');
  assert.equal(await structured.getAttribute('aria-selected'), 'true');
  await preview('sample.elf', 'ELF64', 'files.binary');
  await panel.getByText('18364758544493064720', { exact: true }).waitFor();
  await preview('sample.exe', 'PE32+', 'files.binary');
  await preview('sample.macho', 'Mach-O 64', 'files.binary');
  await preview('sample.gguf', 'Synthetic GGUF', 'files.gguf');
  await panel
    .getByRole('region', { name: '张量', exact: true })
    .getByText('sample.weight')
    .waitFor();
  await inspector.screenshot({ path: join(f.root, 'gguf.png') });

  await preview('sample.zip', '5 / 4 / 1', 'files.zip');
  assert.match(await zipList.innerText(), /nested[\s\S]*目录/);
  const zipWidths = await zipList.locator('.ui-table-wrap').evaluate((el) => ({
    scroll: el.scrollWidth,
    visible: el.clientWidth,
    table: el.querySelector('table')!.getBoundingClientRect().width,
    wrapper: el.getBoundingClientRect().width,
    cells: Array.from(el.querySelectorAll('th, tr:last-child td'), (cell) => ({
      width: cell.getBoundingClientRect().width,
      padding: getComputedStyle(cell).paddingInline,
      whiteSpace: getComputedStyle(cell).whiteSpace,
    })),
  }));
  assert(
    zipWidths.scroll <= zipWidths.visible,
    `The sample ZIP columns must fit at the default inspector width: ${JSON.stringify(zipWidths)}`,
  );
  await inspector.screenshot({ path: join(f.root, 'zip-list.png') });
  const openMember = (name: string) =>
    zipList.getByRole('button', { name: '读取成员 ' + name, exact: true });
  await openMember('nested/hello.txt').focus();
  await page.keyboard.press('Enter');
  await content.getByText('nested member', { exact: true }).waitFor();
  assert.equal(await openMember('nested/hello.txt').getAttribute('aria-pressed'), 'true');
  const source = content.getByRole('region', { name: '来源定位' });
  assert.match(
    await source.innerText(),
    /仅逻辑定位[\s\S]*sample\.zip[\s\S]*归档内成员路径[\s\S]*nested\/hello\.txt/,
  );
  await openMember('hello.txt').click();
  await content.getByText('只读 ZIP 内容', { exact: true }).waitFor();
  await openMember('binary.bin').click();
  await content.getByText(/读取窗口含无效或不完整的 UTF-8/).waitFor();
  await content.getByRole('button', { name: '成员十六进制', exact: true }).click();
  await content.getByText('00000000  00 ff fe 80 41', { exact: true }).waitFor();
  await inspector.screenshot({ path: join(f.root, 'zip.png') });
  await openMember('large.txt').click();
  await content.getByText(/成员超出 1 MiB/).waitFor();
  await content.getByRole('button', { name: '成员十六进制', exact: true }).click();
  await content.getByRole('button', { name: '下一页字节', exact: true }).click();
  assert.match(await content.locator('pre').innerText(), /^00001000/);
  await preview('encrypted-member.zip', /不可读 · 已加密/, 'files.zip');
  assert.equal(await openMember('member.txt').count(), 0);
  await preview('corrupt-member.zip', '1 / 1 / 0', 'files.zip');
  await openMember('member.txt').click();
  await content
    .getByRole('alert')
    .getByText(/corruptData.*Invalid checksum/)
    .waitFor();
  await preview('.sample.swp', '/demo/notes.txt', 'files.vimSwap');
  await panel.getByText('synthetic recovered line', { exact: true }).waitFor();
  await inspector.screenshot({ path: join(f.root, 'vim-swap.png') });

  // Hold replies only after the production handler has already run.
  await observeReportIpc(app);
  await preview('sample.zip', '5 / 4 / 1', 'files.zip');
  await hold(app, 'files.zipMember');
  await openMember('hello.txt').click();
  await waitHeld(app);
  await select('sample.gguf');
  await release(app);
  // Complete a new read in the same pane after the old response was released.
  await read.click();
  await panel.getByText('Synthetic GGUF', { exact: true }).first().waitFor();
  assert.equal(await content.count(), 0);

  await hold(app, 'files.gguf');
  await read.click();
  await waitHeld(app);
  await openInspectorTab(page, '属性与时间');
  await release(app);
  assert.equal(await panel.count(), 0);
  await structured.click();
  await hold(app, 'files.gguf');
  await read.click();
  await waitHeld(app);
  await page.getByRole('button', { name: '释放会话', exact: true }).click();
  await page
    .getByText(/原生会话已释放/)
    .first()
    .waitFor();
  await release(app);
  assert.equal(await panel.count(), 0);
  assert.deepEqual(pageErrors, []);
  const result = {
    passed: true,
    platform: process.platform,
    pageErrors,
    fixtures: 6,
    checks: [
      'keyboard entry and ZIP member',
      'ELF / PE / Mach-O',
      'GGUF metadata and tensor',
      'ZIP text / hex / nested / prefix / encryption / checksum error',
      'Vim Swap text',
      'logical-only SourceRef including ZIP archive and member path',
      'late replies after file, mode and session changes',
    ],
  };
  await writeFile(join(f.root, 'result.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result));
} catch (error) {
  await page.screenshot({ path: join(f.root, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  await app.close();
}
