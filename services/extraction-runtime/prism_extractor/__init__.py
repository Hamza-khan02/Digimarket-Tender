"""PRISM Extraction Runtime - the Python data plane.

Bridges the PRISM control plane (Node.js API) to the DGMarket tender extraction
engine (``tender_extractor``). The engine is imported read-only and never modified.
"""

__version__ = "1.0.0"
WIRE_PROTOCOL_VERSION = 1
