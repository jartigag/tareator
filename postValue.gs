function doPost(e) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
  var datos = JSON.parse(e.postData.contents);
  sheet.appendRow([new Date(), datos.valor]);
  return ContentService.createTextOutput(
    JSON.stringify({"valor": "1"})
  ).setMimeType(ContentService.MimeType.JSON);
}
