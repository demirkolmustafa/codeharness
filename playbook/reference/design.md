## How this team shapes code: deep modules

Use these words exactly, in code comments, documents and reviews.

- **Module**: anything with an interface and an implementation: a function, a class, a package.
- **Interface**: everything a caller must know to use the module correctly. The names and types, and also what must be true before a call, the order calls must come in, how it fails, and what it needs configured.
- **Deep module**: a lot of behaviour behind a small interface. **Shallow module**: an interface nearly as complicated as what is inside, so it hides nothing.
- **Seam**: the place where a module's interface sits, where behaviour can be swapped without editing the callers.
- **Adapter**: one concrete thing that fits a seam (the real database, or its in-memory stand-in).

Principles:

- **Make modules deep.** When designing an interface, ask: can it have fewer entry points, simpler parameters, more hidden inside?
- **The deletion test.** Imagine the module deleted. If its complexity would reappear in every caller, it earns its place. If nothing would be lost, it is a pass-through: fold it into its caller.
- **The interface is where tests go.** Callers and tests use the same entry points. Needing to test past the interface means the module has the wrong shape.
- **One adapter is a guess, two is a seam.** Add a seam only where something really varies across it, normally the real thing and its test stand-in.
- **Accept dependencies, return results.** A module is handed the outside things it needs (a clock, a network client, storage) and gives back a value. It creates neither for itself and changes nothing behind the caller's back.
- **Choose the stand-in by the kind of dependency.** Pure computation: none needed, test directly. Something with a local stand-in (an in-memory database or file system): use the stand-in. Your own service across a network: define the seam, with an in-memory adapter for tests. Someone else's service: hand it in, and fake it in tests.
