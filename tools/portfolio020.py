"""Emit public and desktop portfolio bundles from explicit source regions."""
def render(source, public):
    remaining = {'browser': '      {\n', 'accounts': ''}
    output = []
    region = None
    for line in source.read_text().splitlines(keepends=True):
        if line.startswith('// @Kattnip '):
            _, _, kind, name = line.split()
            if kind == 'begin' and region is None and name in remaining:
                region = name
                replacement = remaining.pop(name)
                if public:
                    output.append(replacement)
            elif kind == 'end' and name == region:
                region = None
            else:
                raise ValueError('Unexpected portfolio region')
        elif not public or region is None:
            output.append(line)
    if region or remaining:
        raise ValueError('Missing portfolio region')
    return ''.join(output)
