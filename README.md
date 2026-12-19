# Loading a messy asset register into the ServiceNow CMDB without creating duplicates

A hand-maintained asset spreadsheet with 1,000 rows, loaded into a ServiceNow CMDB through the Identification and Reconciliation Engine (IRE). The result is 930 configuration items, which is the true number of devices, with no duplicates and a recorded outcome for every row.

This is the second project in a series built around a retailer, Tamberline Retail Group. The first project, a CSDM-aligned service model, is in my `servicenow-csdm-foundation` repository.

## The problem

Tamberline's asset register is a spreadsheet that staff have filled in by hand for years. It has 1,000 rows but describes only 930 devices. Seventy rows are the same device written down again with a slightly different hostname or serial number. Many values are spelled several ways, and some are placeholders such as `N/A`.

Loaded carelessly, a file like this damages a CMDB in two ways:

- **One device becomes two records**, because `TMB-LT-10312` and `TMB-LT-10312.tamberline.example` do not look the same to the platform.
- **Different devices become one record**, because several of them share a placeholder serial number such as `unknown`.

## The result

| Measure | Before (the file) | After (the CMDB) |
|---|---|---|
| Records | 1,000 rows | 930 devices |
| Rows that repeat a device already listed | 70 | 0 duplicates by name, serial number or asset tag |
| Placeholder serial numbers | 58 rows missing or a placeholder | 0 placeholders stored |
| Asset type spellings | 33 | 9 |
| Manufacturer spellings | 43 | 13 |
| Location spellings | 87 | 15 |
| Department spellings | 25 | 8 |
| Status spellings | 17 | 3 |
| Asset tags sitting on two different devices | 6 | 0 |
| Invalid IP addresses | 13 | 0 |
| Purchase dates in the future | 4 | 0 |

Of the 1,000 rows, 926 created a new device and 74 were matched to a device that was already there: the 70 duplicate rows, plus four servers that already existed from the first project. Those four were recognised by name and updated, not created again.

## How it works

```mermaid
flowchart LR
    A[Spreadsheet<br/>1,000 rows] --> B[Staging table<br/>nothing in the CMDB changes]
    B --> C[Profile<br/>count the problems]
    C --> D[Tidy<br/>one spelling per value]
    D --> E[Identification engine<br/>new device or existing one?]
    E --> F[CMDB<br/>930 devices]
    E --> G[Outcome written<br/>back on every row]
```

1. **Stage.** The file is loaded into an import set table. Nothing in the CMDB changes.
2. **Profile.** A read-only script counts the problems, which gives the "before" numbers.
3. **Read the rule.** A read-only script prints the identification rule the instance uses for hardware.
4. **Experiment.** A script sends a few made-up devices to the real engine to confirm how it behaves, then deletes them.
5. **Tidy and load.** Each row is tidied and handed to the engine with `sn_cmdb.IdentificationEngine.createOrUpdateCI`. The engine decides whether it is a new device or an existing one.
6. **Verify.** A read-only script compares the CMDB with the known answer for the file.

## The matching rule decided the design

Before loading anything I printed the hardware identification rule from the instance. In priority order, its active entries match on:

1. product instance ID
2. serial number together with serial number type
3. serial number
4. name
5. MAC address together with name

The file has no product instance ID and no serial number type, so in practice the engine matches on **serial number first, then name**. Everything else follows from that:

- Serial numbers and hostnames had to be tidied before the load, because they are what the engine compares.
- Placeholder serial numbers had to be removed, so those devices fall through to matching on name.
- Asset tag is not part of the rule. That was good news: six tags in the file are on two different devices.

## Testing the engine before trusting it

Before the real load I sent made-up devices to the engine to confirm its behaviour, and deleted them afterwards.

| Test | Sent | Records created | Conclusion |
|---|---|---|---|
| 1 | Four different laptops, each with the serial `unknown` | 1 | A placeholder serial merges different devices. |
| 2 | The same four, with the serial left out | 4 | Without a serial the engine matches on name and keeps them apart. |
| 3 | One laptop written two ways, as written | 2 | Small spelling differences split one device in two. |
| 4 | The same laptop twice, tidied | 1 | Tidy values let the engine recognise the device. |

## Tidying rules

| Value | Rule |
|---|---|
| Hostname | Lower case, no surrounding spaces, domain removed |
| Serial number | Upper case, no surrounding spaces, `S/N` and `SN:` labels removed |
| Asset type | 33 spellings mapped to 9 types, then to a CMDB class |
| Manufacturer | 43 spellings mapped to 13 companies; an existing company record is reused where there is one |
| Location | 87 spellings mapped to the 15 real sites |
| Department | 25 spellings mapped to the 8 real departments |
| Status | 17 spellings mapped to Installed, In Stock or Retired |
| Dates | Four formats converted to one |
| MAC address | Four formats converted to one |

One trap in the data: `Leeds DC` means the data centre, and `Birmingham DC` means the distribution centre.

## What I left out, and why

An empty field is honest. A wrong value is not.

| Left out | Rows | Reason |
|---|---|---|
| Placeholder or missing serial numbers | 58 | They would merge different devices. These devices are matched on name. |
| Invalid IP addresses | 13 | For example `10.20.300.14`, which cannot exist. |
| Asset tags that are on two devices | 12 | The file cannot say which device owns the tag. |
| Purchase dates in the future | 4 | A device cannot have been bought in 2029. |

## Other decisions

- **Newest information wins.** Rows are loaded oldest first, by the date each device was last seen. When two rows describe one device but disagree, the most recent row is applied last.
- **No class for tills or handheld scanners.** The instance has no CMDB class for either, so they are stored as computers with the type recorded in the description. I chose not to create custom classes for a first load.
- **ESXi hosts are stored in the general Server class.** The ESX Server class has its own identification rule, based on a value the spreadsheet does not contain.
- **The "assigned to" column was not loaded.** It names several hundred employees who do not exist as users in the instance. Loading it properly needs a staff list.
- **Model names are stored as text.** I did not create model records, and asset management is out of scope. The platform created asset records for some device classes by itself.

## Every row has an outcome

The load writes the engine's answer back onto each staging row: whether it created a device or matched one, which attribute it matched on, and anything that was left out. The staging table therefore works as an audit trail. For the laptop above, one row says "New device" and the other says it matched an existing device, with the attributes it matched on.

Grouped by state, the 1,000 rows are:

| State | Rows | Meaning |
|---|---|---|
| Inserted | 926 | Created a new device |
| Updated | 57 | Matched an existing device and added newer information |
| Ignored | 17 | Matched an existing device and had nothing new to add |

For the 74 matched rows, the engine reported what it matched on: 63 on name, serial number and MAC address, 7 on name and serial number, and 4 on name alone. The 4 are the servers from the first project, which had no serial number until this load gave them one.

## What the load exposed

Clean data shows you what is still unknown:

- **13 Linux servers are not linked to any service.** The file says they exist, not what they support. Finding that out is the next job.
- **58 devices have no usable serial number.** They are identified by name only, which is weaker.
- **12 rows carried an asset tag that belongs to two devices.** Someone needs to check the physical labels.

## Screenshots

**Before: the problems in the file**

![Profile of the file before cleaning](screenshots/01-before-profile.png)

**Testing the identification engine**

![Experiment with made-up devices](screenshots/02-engine-experiment.png)

**The load**

![Load result](screenshots/03-load-result.png)

**Every row has an outcome**

![Staging rows grouped by outcome](screenshots/04-rows-by-outcome.png)

**After: the check against the known answer**

![Verification after the load](screenshots/05-after-check.png)

## Files

| File | What it does | Changes data? |
|---|---|---|
| `data/messy_assets.csv` | The asset register: 1,000 rows, 930 devices. All data is invented. | |
| `scripts/01_instance_check.js` | Prints the identification rules and device classes on the instance | No |
| `scripts/02_profile_staging.js` | Counts the problems in the staged rows | No |
| `scripts/03_engine_experiment.js` | Tests the engine with made-up devices, then deletes them | Temporarily |
| `scripts/04_load_devices.js` | Tidies each row and loads it through the identification engine | Yes |
| `scripts/05_verify_load.js` | Compares the CMDB with the known answer | No |
| `scripts/99_undo_load.js` | Deletes the devices the load created and resets the rows; starts in dry-run mode | Yes |

The scripts run in **Scripts - Background** on a Personal Developer Instance. The load can be run more than once: rows that already have an outcome are skipped.

## What I learned

- Read the identification rule before designing the load. It decides what has to be cleaned.
- Test the engine with data you can afford to lose before sending it real data.
- Measure before and after. Without the "before" numbers there is nothing to compare the result with.
- Removing a bad value is sometimes the right fix. A placeholder serial number is worse than no serial number.
- A load should leave a trail, so that anyone can ask what happened to a given row.

## Next

Project 3 adds a second data source that disagrees with this one, and uses reconciliation rules to decide which source is trusted for which field.
