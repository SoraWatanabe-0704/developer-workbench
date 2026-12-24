import { strToU8, zipSync } from 'fflate'
import type { TableStructure } from './types'
import { dictionaryRows } from './dbStudio'

const escape = (s: string) =>
  s
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
const ns = 'http://schemas.openxmlformats.org/'
const rel = ns + 'officeDocument/2006/relationships'
const mime = 'application/vnd.openxmlformats-officedocument.'
function relationship(target: string, type: string) {
  return (
    '<Relationships xmlns="' +
    ns +
    'package/2006/relationships"><Relationship Id="rId1" Type="' +
    rel +
    '/' +
    type +
    '" Target="' +
    target +
    '"/></Relationships>'
  )
}
export function officeDictionary(tables: TableStructure[], word: boolean) {
  const rows = dictionaryRows(tables)
  const main = word ? 'word/document.xml' : 'xl/workbook.xml'
  const sheet = 'xl/worksheets/sheet1.xml'
  const files: Record<string, string> = {
    '_rels/.rels': relationship(main, 'officeDocument'),
    '[Content_Types].xml':
      '<Types xmlns="' +
      ns +
      'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/' +
      main +
      '" ContentType="' +
      mime +
      (word ? 'wordprocessingml.document' : 'spreadsheetml.sheet') +
      '.main+xml"/>' +
      (word ? '' : '<Override PartName="/' + sheet + '" ContentType="' + mime + 'spreadsheetml.worksheet+xml"/>') +
      '</Types>'
  }
  if (word) {
    const body = rows
      .map(
        (row, i) =>
          '<w:tr>' +
          row
            .map(
              (v) =>
                '<w:tc><w:p><w:r>' + (i ? '' : '<w:rPr><w:b/></w:rPr>') + '<w:t xml:space="preserve">' + escape(v) + '</w:t></w:r></w:p></w:tc>'
            )
            .join('') +
          '</w:tr>'
      )
      .join('')
    files[main] =
      '<w:document xmlns:w="' +
      ns +
      'wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Data dictionary</w:t></w:r></w:p><w:tbl><w:tblGrid>' +
      '<w:gridCol w:w="1540"/>'.repeat(8) +
      '</w:tblGrid>' +
      body +
      '</w:tbl><w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/></w:sectPr></w:body></w:document>'
  } else {
    const x = ns + 'spreadsheetml/2006/main'
    files[main] =
      '<workbook xmlns="' + x + '" xmlns:r="' + rel + '"><sheets><sheet name="Dictionary" sheetId="1" r:id="rId1"/></sheets></workbook>'
    files['xl/_rels/workbook.xml.rels'] = relationship('worksheets/sheet1.xml', 'worksheet')
    const body = rows
      .map(
        (row, i) =>
          '<row r="' +
          (i + 1) +
          '">' +
          row
            .map(
              (v, j) =>
                '<c r="' + String.fromCharCode(65 + j) + (i + 1) + '" t="inlineStr"><is><t xml:space="preserve">' + escape(v) + '</t></is></c>'
            )
            .join('') +
          '</row>'
      )
      .join('')
    files[sheet] =
      '<worksheet xmlns="' +
      x +
      '"><cols><col min="1" max="8" width="24" customWidth="1"/></cols><sheetData>' +
      body +
      '</sheetData><autoFilter ref="A1:H' +
      rows.length +
      '"/></worksheet>'
  }
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8('<?xml version="1.0" encoding="UTF-8"?>' + v)])))
}
