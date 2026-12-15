import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import '../public/opsmap/phase2b-ui-helpers.js';

const {operatingVehicleColor: color, vehicleColor} = globalThis.Phase2bUi;
test('published operating colors remain stable when assignments are added', () => {
  // Fingerprint only the original assignments. Further keys can be appended.
  const routes = '101 102 103 104 105 106 107 108 109 110 111 112 113 114 115 116 117 118 119 120 121 122 123 124 125 126 127 151 152 153 154 155 156 157 158 159 160 161 162 163 164 165 166 167 168 169 170 171 172 173 175 176 177 178 181 182 183 184 185 186 187 188 189 190 191 201 202 203 204 205 206 207 208 209 210 211 212 213 214 215 216 217 218 219 220 221 222 223 225 226 227 228 229 230 231 232 233 234 235 236 301 302 303 304 305 307 308 309 310 311 312 313 314 316 317 401 402 404 405 406 409 410 412 413 414 416 417 418 419 501 502 503 504 505 506 507 508 509 512 513 514 515 516 517 518 519 520 521 오산신규 척06 척08 호남신규 척07 척02 영남신규 척05 척04 척01 척09 척03 용09'.split(' ');
  const fixed = Object.fromEntries(routes.map(key => [key, color(key)]));
  assert.equal(createHash('sha256').update(JSON.stringify(fixed)).digest('hex'),
    '01449d3a514c7bced8d73f03d9a00d830d2506d623c051f4ae02e63e80c32965');
  for (const k of routes.reverse()) assert.equal(color(k+'호'), fixed[k]);
});
test('fixed colors do not replace daily assignment colors or other map palettes', () => {
  assert.equal(vehicleColor('108'), '#488410');
  assert.equal(vehicleColor('184'), '#3a8618');
  for (const key of ['','오산직송','N+','0101','미확인']) assert.equal(color(key), vehicleColor(key));
});
