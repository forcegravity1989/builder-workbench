# Run in the verified Monica host process environment. HEAD identifies the protocol only.
param(
    [Parameter(Mandatory)][string]$AssistantName,
    [Parameter(Mandatory)][string]$Message,
    [string]$TargetGroupId,
    [string[]]$Mentions,
    [switch]$PrivateChat
)

if ($PrivateChat) {
    if ($TargetGroupId -or $Mentions) { throw 'Invalid private chat target' }
} elseif ([string]::IsNullOrWhiteSpace($TargetGroupId)) {
    throw 'Missing group ID'
}

$uri = 'http://127.0.0.1:3000/push'
$probe = Invoke-WebRequest -UseBasicParsing -Method Head -Uri $uri -MaximumRedirection 0 -ErrorAction Stop
if ($probe.StatusCode -ne 204 -or $probe.Headers['X-Monica-Push'] -notcontains '1') { throw 'Monica push unavailable' }
$payload = @{ assistant = $AssistantName; text = $Message }
if (-not $PrivateChat) { $payload.groupId = $TargetGroupId }
if ($Mentions) { $payload.atAccountList = @($Mentions) }
$body = $payload | ConvertTo-Json -Compress
Add-Type -AssemblyName System.Net.Http -ErrorAction Stop
$handler = [Net.Http.HttpClientHandler]::new()
$handler.AllowAutoRedirect = $false
$handler.UseProxy = $false
$client = [Net.Http.HttpClient]::new($handler)
$success = $false
$code = 'UNKNOWN'
try {
    $content = [Net.Http.StringContent]::new($body, [Text.Encoding]::UTF8, 'application/json')
    $response = $client.PostAsync($uri, $content).GetAwaiter().GetResult()
    $raw = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
    $result = ConvertFrom-Json -InputObject $raw -ErrorAction Stop
    $known = @(
        'MEDIA_PENDING', 'MEDIA_SUBMITTED_MENTION_UNCONFIRMED', 'SEND_FAILED',
        'SESSION_NOT_FOUND', 'SESSION_AMBIGUOUS', 'ASSISTANT_NOT_FOUND',
        'ASSISTANT_AMBIGUOUS', 'ASSISTANT_UNAVAILABLE', 'ASSISTANT_NOT_CONNECTED'
    )
    if ($response.IsSuccessStatusCode -and $true.Equals($result.success)) {
        $success = $true
        $code = 'OK'
    } elseif ($false.Equals($result.success) -and $result.error -is [string] -and $known -ccontains $result.error) {
        $code = $result.error
    }
} catch {
    # Do not leak raw responses or retry an uncertain submission.
    $code = 'UNKNOWN'
} finally {
    $client.Dispose()
}
[pscustomobject]@{ success = $success; code = $code }
