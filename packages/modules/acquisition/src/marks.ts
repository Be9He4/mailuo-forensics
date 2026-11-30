import {
  reportSections,
  type ReportSection,
  type WiMarksAction,
  type WiMarksDocument,
} from '@contracts';
import { invariant } from '@domain/errors';
import { type AcquisitionReader, reportDefinitions } from './reader';

export interface CaseMarksPort {
  read(caseId: string, reportId: string, sha: string): Promise<WiMarksDocument>;
  update(
    caseId: string,
    reportId: string,
    sha: string,
    change: (current: WiMarksDocument) => WiMarksDocument,
    beforePublish: () => void,
  ): Promise<WiMarksDocument>;
}

export class ReportMarksService {
  constructor(
    private readonly reader: AcquisitionReader,
    private readonly store: CaseMarksPort,
    private readonly clock: () => string,
    private readonly scope: () => { mode: string; epoch: number },
  ) {}

  async run(caseId: string, reportId: string, action: WiMarksAction) {
    const { mode, epoch } = this.scope();
    invariant(
      mode === 'read-only-case',
      'WI_MARKS_MODE_FORBIDDEN',
      '请在只读案件中编辑或读取本案标注。',
    );
    const assertCurrent = () =>
      invariant(this.scope().epoch === epoch, 'WI_MARKS_STALE', '模式或案件已切换。');
    const { record } = this.reader.raw(caseId, reportId);
    const verified = (doc: WiMarksDocument) => {
      for (const mark of doc.marks) {
        const [, section, index] = mark.key.split(':');
        try {
          const binding = this.binding(caseId, reportId, section, Number(index));
          invariant(
            binding.category === mark.category && binding.object === mark.object,
            'WI_MARKS_CORRUPT',
            '标注与原始报告条目不匹配。',
          );
        } catch {
          invariant(false, 'WI_MARKS_CORRUPT', '标注与原始报告条目不匹配。');
        }
      }
      return doc;
    };
    if (action.kind === 'list') {
      const doc = await this.store.read(caseId, reportId, record.sha256);
      assertCurrent();
      return verified(doc);
    }
    const binding =
      action.kind === 'save' ? this.binding(caseId, reportId, action.section, action.index) : null;
    const updated = await this.store.update(
      caseId,
      reportId,
      record.sha256,
      (previous) => {
        assertCurrent();
        verified(previous);
        if (action.kind === 'delete') {
          invariant(
            previous.marks.some((mark) => mark.key === action.key),
            'REPORT_ROW_NOT_FOUND',
            '该标注不存在。',
          );
          return { ...previous, marks: previous.marks.filter((mark) => mark.key !== action.key) };
        }
        const index = previous.marks.findIndex((mark) => mark.key === binding!.key);
        const marks = [...previous.marks];
        const mark = { ...binding!, tag: action.tag, note: action.note, time: this.clock() };
        if (index < 0) marks.push(mark);
        else marks[index] = mark;
        return { ...previous, marks };
      },
      assertCurrent,
    );
    assertCurrent();
    return updated;
  }

  private binding(caseId: string, reportId: string, section: string, index: number) {
    invariant(
      (reportSections as readonly string[]).includes(section) &&
        Number.isSafeInteger(index) &&
        index >= 0,
      'REPORT_ROW_NOT_FOUND',
      '没有可标注的原始条目。',
    );
    const source = section as ReportSection;
    const { raw, row } = this.reader.row(caseId, reportId, source, index);
    const category = reportDefinitions[source].label;
    invariant(
      raw !== null && !row.issues.some((issue) => issue.field === '$row'),
      'REPORT_ROW_NOT_FOUND',
      '原条目结构异常，无法标注。',
    );
    const values = row.fields;
    const object = ['object', 'name', 'title', 'path', 'query', 'account', 'message', 'id']
      .map((field) => values[field]?.value)
      .find((value): value is string => typeof value === 'string' && Boolean(value.trim()));
    return {
      key: 'case:' + source + ':' + index,
      category,
      object:
        object?.slice(0, 512).replace(/[\uD800-\uDBFF]$/u, '') ?? category + ' #' + (index + 1),
    };
  }
}
