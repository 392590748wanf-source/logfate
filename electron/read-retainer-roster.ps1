$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$game = @(Get-Process -Name ffxiv_dx11 -ErrorAction SilentlyContinue)
if ($game.Count -eq 0) { '{"state":"stopped"}'; exit }
if ($game.Count -ne 1) { '{"state":"multiple"}'; exit }

$source = @"
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;

public sealed class GilFateGameReader : IDisposable {
    const uint QueryAndRead = 0x1010;
    readonly IntPtr handle;

    [DllImport("kernel32.dll", SetLastError=true)]
    static extern IntPtr OpenProcess(uint access, bool inheritHandle, int processId);

    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool ReadProcessMemory(IntPtr handle, IntPtr address, byte[] bytes, UIntPtr size, out UIntPtr read);

    [DllImport("kernel32.dll")]
    static extern bool CloseHandle(IntPtr handle);

    public GilFateGameReader(int processId) {
        handle = OpenProcess(QueryAndRead, false, processId);
        if (handle == IntPtr.Zero) throw new Win32Exception();
    }

    public byte[] Read(long address, int size) {
        var bytes = new byte[size];
        UIntPtr received;
        bool success = ReadProcessMemory(handle, new IntPtr(address), bytes, (UIntPtr)size, out received);
        if (!success || received.ToUInt64() != (ulong)size) throw new Win32Exception();
        return bytes;
    }

    public void Dispose() { CloseHandle(handle); }
}
"@

function Output-Roster($value) {
    ConvertTo-Json -InputObject $value -Depth 5 -Compress
}

function Get-GameName([byte[]]$data, [int]$start, [int]$size) {
    $end = [Array]::IndexOf($data, [byte]0, $start, $size)
    if ($end -le $start) { throw 'invalid-name' }
    $name = [Text.UTF8Encoding]::new($false, $true).GetString($data, $start, $end - $start)
    if ($name -notmatch "^[\p{L}\p{M}\p{N}·'’ -]{1,32}$") { throw 'invalid-name' }
    return $name
}

function Read-ItemPages($reader, [long]$pointer, [int]$firstSlot, [int]$firstType, [int]$pages, [int]$slots, [string]$label) {
    $rows = @(for ($page=0; $page -lt $pages; $page++) {
        $type = $firstType + $page
        $container = $reader.Read($pointer + ($firstSlot+$page)*0x20,0x20)
        if ([BitConverter]::ToInt32($container,0x10) -ne $type -or
            [BitConverter]::ToInt32($container,0x14) -ne $slots -or $container[0x18] -ne 1) { return $null }
        $address = [BitConverter]::ToInt64($container,8)
        if ($address -lt 0x10000) { return $null }
        $items = $reader.Read($address,$slots*0x48)
        # Retry a later poll if the game was writing this page during the read.
        if ([Convert]::ToBase64String($items) -ne [Convert]::ToBase64String($reader.Read($address,$slots*0x48))) { return $null }
        for ($slot=0; $slot -lt $slots; $slot++) {
            $offset=$slot*0x48
            $itemId=[BitConverter]::ToUInt32($items,$offset+0x10)
            if (!$itemId) { continue }
            $qty=[BitConverter]::ToInt32($items,$offset+0x14)
            if ($items[$offset+0x0e] -ne 0 -or [BitConverter]::ToInt32($items,$offset+8) -ne $type -or
                $qty -lt 1 -or $qty -gt 9999 -or $itemId -ge 500000) { return $null }
            $flags=$items[$offset+0x1c]
            $quality=if ($flags -band 8) {'收藏品'} elseif ($flags -band 1) {'HQ'} else {'NQ'}
            @{itemId=$itemId;quantity=$qty;quality=$quality;location="$label $($page+1)";position=($page*$slots+$slot);slot=($slot+1)}
        }
    })
    return @{rows=$rows}
}

function Get-ItemOrderModuleAddress($reader, [long]$base) {
    $reference=$reader.Read($base+0x5f72f,10)
    if ([BitConverter]::ToString($reference) -notmatch '^48-8B-1D-(?:[0-9A-F]{2}-){4}8B-7C-24$') { return 0 }
    $pointer=$base+0x5f72f+7+[BitConverter]::ToInt32($reference,3)
    $framework=[BitConverter]::ToInt64($reader.Read($pointer,8),0)
    $ui=[BitConverter]::ToInt64($reader.Read($framework+0x2b68,8),0)
    if ($ui -lt 0x10000) { return 0 }
    return $ui+0x8f938
}

function Read-InventoryOrder($reader, [long]$sorterAddress, [int]$type, [int]$pageCount, [int]$slots) {
    if ($sorterAddress -lt 0x10000) { return $null }
    $sorter=$reader.Read($sorterAddress,0x68)
    $start=[BitConverter]::ToInt64($sorter,8)
    $end=[BitConverter]::ToInt64($sorter,16)
    $count=$pageCount*$slots
    if ([BitConverter]::ToInt32($sorter,0) -ne $type -or [BitConverter]::ToInt32($sorter,0x28) -ne $slots -or
        $start -lt 0x10000 -or $end-$start -ne $count*8) { return $null }
    if ($type -eq 10000 -and ([BitConverter]::ToInt32($sorter,0x38) -ne -1 -or [BitConverter]::ToInt32($sorter,0x3c) -ne 100)) { return $null }
    $entries=$reader.Read($start,$count*8)
    $order=@{}
    for ($position=0; $position -lt $count; $position++) {
        $address=[BitConverter]::ToInt64($entries,$position*8)
        if ($address -lt 0x10000) { return $null }
        $entry=$reader.Read($address,4)
        $page=[BitConverter]::ToUInt16($entry,0)
        $slot=[BitConverter]::ToUInt16($entry,2)
        $physical=$page*$slots+$slot
        if ($page -ge $pageCount -or $slot -ge $slots -or $order.ContainsKey($physical)) { return $null }
        $order[$physical]=$position
    }
    if ([Convert]::ToBase64String($entries) -ne [Convert]::ToBase64String($reader.Read($start,$count*8))) { return $null }
    if ($type -eq 10000 -and [Convert]::ToBase64String($sorter,0,0x40) -ne [Convert]::ToBase64String($reader.Read($sorterAddress,0x40))) { return $null }
    return $order
}

function Read-SortedItemPages($reader, [long]$pointer, [long]$sorter,
    [int]$firstSlot, [int]$type, [int]$pageCount, [int]$slots, [string]$label, [bool]$appendPage) {
    try {
        $result=Read-ItemPages $reader $pointer $firstSlot $type $pageCount $slots $label
        if (!$result) { return $null }
        $order=Read-InventoryOrder $reader $sorter $type $pageCount $slots
        if (!$order) { return $null }
        foreach($row in $result.rows) {
            $position=$order[$row.position]
            $row.position=$position
            $row.slot=($position % $slots)+1
            $row.location=if ($appendPage) {$label+' '+([Math]::Floor($position/$slots)+1)} else {$label}
        }
        $result.rows=@($result.rows | Sort-Object { $_.position })
        return $result
    } catch { return $null }
}

function Get-RetainerSorter($reader, [byte[]]$orderState, [uint64]$id) {
    # The sorter map is keyed by retainer ID. Resolve only the game UI's active entry.
    $head=[BitConverter]::ToInt64($orderState,8)
    $count=[BitConverter]::ToInt64($orderState,16)
    if ($head -lt 0x10000 -or $count -lt 1 -or $count -gt 20) { return 0 }
    $node=[BitConverter]::ToInt64($reader.Read($head,16),8)
    for ($index=0; $index -lt $count -and $node -ne $head -and $node -ge 0x10000; $index++) {
        $entry=$reader.Read($node,48)
        $key=[BitConverter]::ToUInt64($entry,32)
        if ($id -eq $key) { return [BitConverter]::ToInt64($entry,40) }
        $node=[BitConverter]::ToInt64($entry, $(if ($id -lt $key) {0} else {16}))
    }
    return 0
}

function Read-RetainerInventory($reader, [long]$pointer, [long]$orderModule, [long]$retainerAddress) {
    try {
        $manager=$reader.Read($retainerAddress,0x2ec)
        if ($manager[0x2da] -ne 1) { return $null }
        $id=[BitConverter]::ToUInt64($manager,0x2e0)
        $objectId=[BitConverter]::ToUInt32($manager,0x2e8)
        if (!$id -or !$objectId) { return $null }
        $orderState=$reader.Read($orderModule+0xb8,24)
        if ([BitConverter]::ToUInt64($orderState,0) -ne $id) { return $null }
        $summarySlot=-1
        for ($slot=0; $slot -lt 10; $slot++) {
            if ([BitConverter]::ToUInt64($manager,$slot*0x48) -eq $id) { $summarySlot=$slot; break }
        }
        if ($summarySlot -lt 0) { return $null }
        $sorter=Get-RetainerSorter $reader $orderState $id
        $hexId='{0:X}' -f $id
        $bag=Read-SortedItemPages $reader $pointer $sorter 19 10000 7 25 ('雇员背包 · '+$hexId) $false
        if (!$bag -or (!$bag.rows.Length -and $manager[$summarySlot*0x48+0x2b] -ne 0)) { return $null }
        # Closed and switching bags can still expose occupied slots from a previous retainer.
        if ([Convert]::ToBase64String($orderState) -ne [Convert]::ToBase64String($reader.Read($orderModule+0xb8,24)) -or
            [Convert]::ToBase64String($manager,0x2da,18) -ne [Convert]::ToBase64String($reader.Read($retainerAddress+0x2da,18)) -or
            [BitConverter]::ToUInt64($reader.Read($retainerAddress+$summarySlot*0x48,8),0) -ne $id) { return $null }
        return @{id=$hexId;rows=$bag.rows}
    } catch { return $null }
}

function Read-ItemInventory($reader, [long]$base, [long]$retainerAddress) {
    try {
        $reference=$reader.Read($base+0x54c020,9)
        if ([BitConverter]::ToString($reference) -notmatch '^48-8D-0D-(?:[0-9A-F]{2}-){4}81-C2$') { return $null }
        $manager=$base+0x54c020+7+[BitConverter]::ToInt32($reference,3)
        $pointer=[BitConverter]::ToInt64($reader.Read($manager+0x1e08,8),0)
        if ($pointer -lt 0x10000) { return $null }
        $bags=$saddle=$premiumSaddle=$retainer=$null
        try {
            $orderModule=Get-ItemOrderModuleAddress $reader $base
            if ($orderModule) {
                $bags=Read-SortedItemPages $reader $pointer ([BitConverter]::ToInt64($reader.Read($orderModule+0x48,8),0)) 0 0 4 35 '物品栏' $true
                $saddle=Read-SortedItemPages $reader $pointer ([BitConverter]::ToInt64($reader.Read($orderModule+0xd0,8),0)) 80 4000 2 35 '陆行鸟鞍囊' $false
                $premiumSaddle=Read-SortedItemPages $reader $pointer ([BitConverter]::ToInt64($reader.Read($orderModule+0xd8,8),0)) 82 4100 2 35 '额外陆行鸟鞍囊' $false
                $retainer=Read-RetainerInventory $reader $pointer $orderModule $retainerAddress
            }
        } catch { }
        $company=Read-ItemPages $reader $pointer 43 20000 5 50 '部队箱'
        # Unopened company containers report IsLoaded with empty pages on this build.
        if ($company -and !$company.rows.Length) { $company=$null }
        return @{bags=$bags;company=$company;saddle=$saddle;premiumSaddle=$premiumSaddle;retainer=$retainer}
    } catch { return $null }
}

try {
    $process = $game[0]
    $executable = $process.MainModule
    $versionPath = Join-Path (Split-Path -LiteralPath $executable.FileName) 'ffxivgame.ver'
    $version = [IO.File]::ReadAllText($versionPath).TrimStart([char]0xfeff).Trim()
    if ($version -ne '2026.11.25.0000.0000') { Output-Roster @{state='unsupported'; version=$version}; exit }

    Add-Type -TypeDefinition $source
    $reader = [GilFateGameReader]::new($process.Id)
    try {
        $base = $executable.BaseAddress.ToInt64()
        # PlayerState and RetainerManager references, verified against the CN build above.
        # The structure fields are documented in aers/FFXIVClientStructs.
        $playerReference = $reader.Read($base + 0x956e22, 20)
        $retainerReference = $reader.Read($base + 0x1a85ca4, 10)
        if ([BitConverter]::ToString($playerReference) -notmatch '^48-8D-0D-(?:[0-9A-F]{2}-){4}E8-(?:[0-9A-F]{2}-){4}84-C0-75-06-F6-43-18-02$' -or
            [BitConverter]::ToString($retainerReference) -notmatch '^48-8D-0D-(?:[0-9A-F]{2}-){4}48-8B-18$') {
            Output-Roster @{state='unsupported'; version=$version}
            exit
        }
        $playerAddress = $base + 0x956e22 + 7 + [BitConverter]::ToInt32($playerReference,3)
        $retainerAddress = $base + 0x1a85ca4 + 7 + [BitConverter]::ToInt32($retainerReference,3)
        $player = $reader.Read($playerAddress, 0x70)
        $characterId = [BitConverter]::ToUInt64($player, 0x68)
        if ($player[0] -ne 1 -or $characterId -eq 0) { Output-Roster @{state='login'}; exit }
        $characterName = Get-GameName $player 1 64
        $inventory = Read-ItemInventory $reader $base $retainerAddress
        $check = $reader.Read($playerAddress,0x70)
        if ($check[0] -ne 1 -or [BitConverter]::ToUInt64($check,0x68) -ne $characterId) {
            Output-Roster @{state='loading'}
            exit
        }
        $result=@{state='bell';processId=$process.Id;characterId=$characterId.ToString();characterName=$characterName;inventory=$inventory}
        $manager = $reader.Read($retainerAddress, 0x310)
        if ($manager[0x2da] -ne 1) { Output-Roster $result; exit }

        $order = @{}
        for ($position=0; $position -lt 10; $position++) {
            $slot = [int]$manager[0x2d0+$position]
            if ($slot -lt 10 -and !$order.ContainsKey($slot)) { $order[$slot]=$position }
        }
        $retainers = @(for ($slot=0; $slot -lt 10; $slot++) {
            $offset = $slot*0x48
            $id = [BitConverter]::ToUInt64($manager,$offset)
            if ($id -eq 0) { continue }
            $name = Get-GameName $manager ($offset+8) 32
            $position = if ($order.ContainsKey($slot)) {$order[$slot]} else {10+$slot}
            @{id=('{0:X}' -f $id); name=$name; position=$position}
        })
        $check = $reader.Read($playerAddress, 0x70)
        $again = $reader.Read($retainerAddress, 0x2dc)
        if ($check[0] -ne 1 -or [BitConverter]::ToUInt64($check,0x68) -ne $characterId -or
            (Get-GameName $check 1 64) -ne $characterName -or
            [Convert]::ToBase64String($again) -ne [Convert]::ToBase64String($manager,0,0x2dc)) {
            Output-Roster @{state='loading'}
            exit
        }
        $ordered = @($retainers | Sort-Object { $_.position })
        $result.state='ready'
        $result.retainers=$ordered
        Output-Roster $result
    } finally { $reader.Dispose() }
} catch {
    $errorCode = $_.Exception
    while ($errorCode.InnerException) { $errorCode=$errorCode.InnerException }
    if ($errorCode -is [ComponentModel.Win32Exception] -and $errorCode.NativeErrorCode -eq 5) {
        Output-Roster @{state='denied'}
    } elseif ($errorCode.Message -eq 'invalid-name') {
        Output-Roster @{state='loading'}
    } else {
        Output-Roster @{state='unavailable'}
    }
}
