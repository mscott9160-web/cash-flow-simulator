// The second and third Wednesday of next month, so the bill can always move to payday in the same month.
var first = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1);
var wednesday = 8 + ((3 - first.getDay() + 7) % 7);
var months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function pad(number) {
  return number < 10 ? "0" + number : String(number);
}
function typed(day) {
  return first.getFullYear() + "-" + pad(first.getMonth() + 1) + "-" + pad(day);
}
function shown(day) {
  return months[first.getMonth()] + " " + day;
}

output.billDate = typed(wednesday);
output.payDate = typed(wednesday + 7);
output.billDay = shown(wednesday);
output.payDay = shown(wednesday + 7);
// Two-digit days late in next month, for the pictures at the largest text sizes.
output.twentiethDate = typed(20);
output.lateDate = typed(28);
