# Quodlang diff

**A pull request changes a discount. Who pays more?**

This action answers under the pull request. It compares the rules written in [Quodlang](https://quod-lang.github.io/quodlang/) before and
after, says which results change and for which inputs, and checks that the code still keeps its contracts, for every input.

> ### Quodlang: the results of 1 function change
>
> **`price`** in rules/price.quod: the result changes **only when client is Partner** (proved)
>
> | client | amount | main | this PR | |
> | :-- | --: | --: | --: | --: |
> | Partner | 100 | 90 | **85** | −5 |
> | Partner | 55 | 50 | **53** | +3 |
>
> The result is lower for some inputs and higher for others.
>
> The code keeps its contracts (proved, 1 program).

The pull request gives partners 15 percent off instead of 10. The better discount also takes an order of 55 under the limit of free
shipping, so that customer pays more. No line of the diff says so.
See it on [a real pull request](https://github.com/quod-lang/quod-diff-demo/pull/1).

## Is it for you?

The action reads rules written in Quodlang, and only those: it says nothing of a change in Python, TypeScript or C#. It is made for the few
functions where a wrong result costs money or gives a right to the wrong person: a price, a discount, a refund, a quota, who may see what.
You write such a rule in a small file, and Quodlang builds it to Python, C# or Rust for the rest of your program. This is the one of the
example, without its contract:

```rust
enum Client { Standard, Loyal, Partner }

// in percent
fn discount(client: Client) -> int {
  match client { Standard => 0, Loyal => 5, Partner => 10 }
}

fn left(client: Client, amount: int) -> int {
  amount - amount * discount(client) / 100
}

fn shipping(left: int) -> int {
  if left >= 50 { 0 } else { 6 }
}
```

No rule yet? [Your first one](https://github.com/quod-lang/quodlang/blob/main/docs/first-rule.md) takes ten minutes, and
[this page](https://quod-lang.github.io/quodlang/diff/) shows the same comparison in the browser, with nothing to install.

## Use it

Add this file to your repository, as `.github/workflows/quodlang.yml`:

```yaml
name: Quodlang
on: pull_request
permissions:
  contents: read
  pull-requests: write
jobs:
  rules:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: quod-lang/quod-diff-action@v1
```

Nothing else to install: the action downloads Quod, the compiler of Quodlang, with its solver, Z3. It needs no account and no key, and your
code stays on the machine that GitHub runs the job on.

## What the comment says

- **Only when**: it is proved that nobody else is concerned. Some of the inputs named may keep their result.
- **When, and only then**: it is proved too that each of the inputs named changes.
- **The table** gives examples, looked for around the limits of the two versions. When results go both ways, it shows one of each. It is not
  the list of all that changes.
- **Not decided**: the solver found no input and proved nothing. A person has to look.
- **This comes from**: the function itself is as before, and a definition that it uses was rewritten. When several were, all those that can be the
  cause are named.
- **It can happen**: a contract is broken, and these calls of the program lead there, one on each line.

The contracts are compared, and the check says whether the code keeps them.

## When the check fails

A change of results never fails the check: changing a rule is often the point, and a person decides. It fails when

- the code does not keep a contract, a contract accepts two results for the same input, or a program has an error: the line is marked in the
  pull request, with an input when there is one;
- a contract that a person sealed is no longer the one of the program.

When `contracts.lock` itself is changed, the comment says so and the check does not fail. Give that file a
[CODEOWNERS](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners)
rule, so that the right person approves it.

## Good to know

- There is one comment for a pull request, written again at each push. A pull request that touches no Quod program gets none.
- On a pull request from a fork, GitHub gives no right to comment: the same report is in the summary of the run, and the lines are marked. Do
  not use `pull_request_target` to get around it; the action refuses it.
- The action runs nothing of what the pull request contains, and proves everything again: proofs remembered in a `.quod-cache` folder are
  deleted first.
- It runs on Linux (x64), macOS (Apple silicon) and Windows (x64).

| Input | Default | |
| :-- | :-- | :-- |
| `working-directory` | `.` | The folder of the Quod programs |
| `compare-with` | | Another version to compare with; give `fetch-depth: 0` to `actions/checkout` then |
| `version` | `1.13.0` | The version of Quod |
| `quod-path` | | A `quod` already on the machine, instead of the download |
| `token` | `github.token` | The token that writes the comment |

The outputs are `changed`, the number of functions whose results change, and `errors`.

[Tell us](https://github.com/quod-lang/quodlang/issues) what is missing. Apache 2.0.
