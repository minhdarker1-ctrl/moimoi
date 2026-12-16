import assert from "node:assert/strict";
import { test } from "node:test";
import { sanitizeMechanicalText } from "./ttsSanitizer.ts";

test("sanitizeMechanicalText chuyển đổi ký hiệu và thuật ngữ kỹ thuật sang âm đọc tự nhiên", () => {
  const input = "Gia công bằng tia lửa điện EDM đạt độ nhám $Ra$ = 0,5 mm và nhiệt độ 1000°C";
  const output = sanitizeMechanicalText(input);

  assert.ok(output.includes("E-D-M"), "Chuyển EDM thành E-D-M");
  assert.ok(output.includes("R a"), "Chuyển $Ra$ thành R a");
  assert.ok(output.includes("0,5 mi-li-mét") || output.includes("mi-li-mét"), "Chuyển mm thành mi-li-mét");
  assert.ok(output.includes("độ C"), "Chuyển °C thành độ C");
  assert.ok(!output.includes("$"), "Đã làm sạch ký hiệu đô-la");
});

test("sanitizeMechanicalText không phá vỡ từ tiếng Việt có chứa 'ra' hoặc 'es/ei/phi'", () => {
  const input = "Kiểm tra khả năng tạo ra bề mặt có độ nhám Ra = 0,8 mm theo phi tiêu chuẩn";
  const output = sanitizeMechanicalText(input);

  assert.ok(output.includes("Kiểm tra"), "Giữ nguyên từ Kiểm tra");
  assert.ok(output.includes("tạo ra"), "Giữ nguyên từ tạo ra");
  assert.ok(output.includes("R a = 0,8 mi-li-mét"), "Chỉ đổi Ra kỹ thuật thành R a");
});

test("sanitizeMechanicalText chuẩn hóa các thuật ngữ Lean Manufacturing", () => {
  const input = "Chỉ số Takt time và Lead time trong hệ thống JIT";
  const output = sanitizeMechanicalText(input);

  assert.ok(output.includes("Tác time"), "Chuẩn hóa Takt time");
  assert.ok(output.includes("Lít time"), "Chuẩn hóa Lead time");
  assert.ok(output.includes("J-I-T"), "Chuẩn hóa JIT");
});

test("sanitizeMechanicalText chuẩn hóa ký hiệu và công thức Cơ sở thiết kế máy 2", () => {
  const input = "Hệ số trượt tương đối ψ0, ψmax và góc ôm α1 ≥ 120°, lực ly tâm qm·v², e^(fα), Zmin, vận tốc 15 m/s, 1450 v/p, công suất 5 kW, mômen 100 Nmm";
  const output = sanitizeMechanicalText(input);

  assert.ok(output.includes("pờ-xi không"), "Chuẩn hóa ψ0");
  assert.ok(output.includes("pờ-xi mắc"), "Chuẩn hóa ψmax");
  assert.ok(output.includes("an-pha 1"), "Chuẩn hóa α1");
  assert.ok(output.includes("lớn hơn hoặc bằng"), "Chuẩn hóa ≥");
  assert.ok(output.includes("quy mờ nhân v bình phương"), "Chuẩn hóa qm·v²");
  assert.ok(output.includes("e mũ ép an-pha"), "Chuẩn hóa e^(fα)");
  assert.ok(output.includes("Zét min"), "Chuẩn hóa Zmin");
  assert.ok(output.includes("15 mét trên giây"), "Chuẩn hóa m/s");
  assert.ok(output.includes("1450 vòng trên phút"), "Chuẩn hóa v/p");
  assert.ok(output.includes("5 ki-lô-oát"), "Chuẩn hóa kW");
  assert.ok(output.includes("100 niu-tơn mi-li-mét"), "Chuẩn hóa Nmm");
});
