$ErrorActionPreference = 'Stop'
try {
Add-Type -AssemblyName System.Speech
$voice = New-Object System.Speech.Synthesis.SpeechSynthesizer
    $voice.SetOutputToWaveFile("$env:RUNNER_TEMP\question.wav")
    $prompt = New-Object System.Speech.Synthesis.PromptBuilder
    $prompt.AppendBreak([TimeSpan]::FromSeconds(5))
    $prompt.AppendText('What is seven times eight?')
    $prompt.AppendBreak([TimeSpan]::FromSeconds(8))
    $voice.Speak($prompt)
}catch{
    if ($voice) { $voice.Dispose(); $voice = $null }
    node .github/windows-qa/question.cjs
    if ($LASTEXITCODE) { throw 'Fallback speech synthesis failed' }
}finally{
    if ($voice) { $voice.Dispose() }
}
