function Test-CanonicalPrivateIpv4Cidr([string]$Value) {
  if ($Value -notmatch '^(\d{1,3}(?:[.]\d{1,3}){3})/(\d{1,2})$') { return $false }
  $addressText = $Matches[1]
  $prefix = [int]$Matches[2]
  $address = $null
  if (-not [System.Net.IPAddress]::TryParse($addressText, [ref]$address) -or
      $address.AddressFamily -ne [System.Net.Sockets.AddressFamily]::InterNetwork -or
      $address.ToString() -ne $addressText -or $prefix -lt 16 -or $prefix -gt 32) { return $false }
  $octets = $address.GetAddressBytes()
  if (-not ($octets[0] -eq 10 -or
      ($octets[0] -eq 172 -and $octets[1] -ge 16 -and $octets[1] -le 31) -or
      ($octets[0] -eq 192 -and $octets[1] -eq 168))) { return $false }
  $fullBytes = [int][Math]::Floor($prefix / 8)
  $remainingBits = $prefix % 8
  $zeroStart = $fullBytes
  if ($remainingBits -gt 0) {
    $mask = [int](256 - [Math]::Pow(2, 8 - $remainingBits))
    if (([int]$octets[$fullBytes] -band $mask) -ne [int]$octets[$fullBytes]) { return $false }
    $zeroStart = $fullBytes + 1
  }
  for ($index = $zeroStart; $index -lt 4; $index++) {
    if ($octets[$index] -ne 0) { return $false }
  }
  return $true
}

function Assert-HostLanFirewallPolicy(
  [string]$NodePath,
  [string]$HostPort,
  [string]$AllowedClientSubnet
) {
  if (-not (Test-CanonicalPrivateIpv4Cidr $AllowedClientSubnet)) {
    throw 'The protected LAN configuration contains an invalid client subnet.'
  }
  foreach ($requiredCommand in @(
    'Get-NetFirewallRule', 'Get-NetFirewallPortFilter',
    'Get-NetFirewallAddressFilter', 'Get-NetFirewallApplicationFilter'
  )) {
    if (-not (Get-Command $requiredCommand -ErrorAction SilentlyContinue)) {
      throw 'Windows Defender Firewall query cmdlets are required to verify the installed Host LAN policy.'
    }
  }

  $expectedNode = [IO.Path]::GetFullPath($NodePath)
  $allowRules = @(Get-NetFirewallRule -DisplayName 'DR Clinic Host POC HTTPS LAN Allow' -ErrorAction Stop)
  $blockRules = @(Get-NetFirewallRule -DisplayName 'DR Clinic Host POC HTTPS Public Block' -ErrorAction Stop)
  if ($allowRules.Count -ne 1 -or $blockRules.Count -ne 1) {
    throw 'The exact Host LAN Allow and Public Block firewall rules must both exist exactly once.'
  }

  function Test-RuleFilters($Rule, [string]$ExpectedAction, [string[]]$ExpectedProfiles, [string]$ExpectedRemote) {
    if ($Rule.Enabled -ne $true -and [string]$Rule.Enabled -ne 'True') { return $false }
    if ([string]$Rule.Direction -ne 'Inbound' -or [string]$Rule.Action -ne $ExpectedAction) { return $false }
    $profiles = @(([string]$Rule.Profile) -split '[,\s]+' | Where-Object { $_ -ne '' })
    if ($profiles.Count -ne $ExpectedProfiles.Count) { return $false }
    foreach ($profile in $ExpectedProfiles) { if ($profiles -notcontains $profile) { return $false } }

    $portFilters = @(Get-NetFirewallPortFilter -AssociatedNetFirewallRule $Rule -ErrorAction Stop)
    $addressFilters = @(Get-NetFirewallAddressFilter -AssociatedNetFirewallRule $Rule -ErrorAction Stop)
    $applicationFilters = @(Get-NetFirewallApplicationFilter -AssociatedNetFirewallRule $Rule -ErrorAction Stop)
    if ($portFilters.Count -ne 1 -or $addressFilters.Count -ne 1 -or $applicationFilters.Count -ne 1) { return $false }
    $port = $portFilters[0]
    $address = $addressFilters[0]
    $application = $applicationFilters[0]

    $protocol = [string]$port.Protocol
    if ($protocol -notin @('TCP','6') -or [string]$port.LocalPort -ne $HostPort) { return $false }
    if ([IO.Path]::GetFullPath([string]$application.Program) -ne $expectedNode) { return $false }
    $remoteValues = @($address.RemoteAddress | ForEach-Object { [string]$_ })
    if ($remoteValues.Count -ne 1 -or $remoteValues[0] -ne $ExpectedRemote) { return $false }
    return $true
  }

  if (-not (Test-RuleFilters $allowRules[0] 'Allow' @('Domain','Private') $AllowedClientSubnet) -or
      -not (Test-RuleFilters $blockRules[0] 'Block' @('Public') 'Any')) {
    throw 'The installed Host LAN firewall filters differ from the DPAPI-protected subnet and expected profiles. Refusing service upgrade/start.'
  }
}