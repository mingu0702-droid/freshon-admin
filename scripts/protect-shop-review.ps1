# Windows 격리 검증용. JSON 원문이나 예외를 출력하지 않는다.
param([Parameter(Mandatory)][string]$Destination)
$ErrorActionPreference='Stop'
try {
  $utf=[Text.UTF8Encoding]::new($false,$true)
  $inputStream=[Console]::OpenStandardInput()
  $buffer=[byte[]]::new(65537)
  $n=0
  while ($n -lt $buffer.Length) {
    $r=$inputStream.Read($buffer,$n,$buffer.Length-$n)
    if (!$r) {break}
    $n+=$r
  }
  if ($n -gt 65536) {throw 'SIZE'}
  $text=$utf.GetString($buffer,0,$n).TrimStart([char]0xFEFF)
  $data=$text | ConvertFrom-Json -AsHashtable -Depth 24
  if (!$data.candidate -or $data.status -ne 'REVIEW_ONLY') {throw 'FORMAT'}
  foreach($a in @($data.candidate.canonicalRoad,$data.candidate.canonicalLot)){
    if ($a -isnot [string] -or $a -notmatch '[\uAC00-\uD7A3]' -or $a -match '[\uFFFD?\x00-\x1F]'){throw 'ADDRESS'}
  }
  if (($data|ConvertTo-Json -Compress -Depth 24).Contains([char]0xFFFD)){throw 'ENCODING'}
  if (![IO.Path]::IsPathFullyQualified($Destination) -or !($Destination.EndsWith('.dpapi'))){throw 'PATH'}
  $scope=[Security.Cryptography.DataProtectionScope]::CurrentUser
  $sealed=[Security.Cryptography.ProtectedData]::Protect($utf.GetBytes($text),$null,$scope)
  $out=[IO.File]::Open($Destination,'CreateNew','Write','None')
  try {$out.Write($sealed,0,$sealed.Length)} finally {$out.Dispose()}
  $bytes=[Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($Destination),$null,$scope)
  if (!$utf.GetString($bytes).Equals($text,[StringComparison]::Ordinal)){throw 'INVALID'}
  [Console]::WriteLine('VERIFIED')
} catch {[Console]::WriteLine('REVIEW_INVALID');exit 2}
