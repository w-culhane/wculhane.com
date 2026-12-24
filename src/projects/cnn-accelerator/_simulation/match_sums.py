"""Find how gates add many numbers at once, for extract_adders.py.

This starts from bits that are known to be added, in a column for each power of two. Whenever some
gates make both the sum and the carry of two or three bits in a column, those are full or half
adders, and what they make goes in the columns too. In the end, two numbers are left whose sum is
the result, and the gates after those are a carry tree.
"""

import itertools

SHORT = 1 << 12  # cycles to compare, since this tries many combinations
ONES = (1 << SHORT) - 1
MOST = 20000  # steps in looking for the two numbers
DEEPEST = 8  # rows of full adders


def either(value, known):
    return value in known or value ^ ONES in known


class Columns:
    def __init__(self, present, bits, deepest=DEEPEST):
        self.deepest = deepest
        self.present, self.bits = present, bits  # present: every value that a gate makes, or that comes in
        self.columns, self.rows = [[] for _ in range(bits)], {}
        self.found = {}  # value: (column, row) of each full adder

    def put(self, column, value, row=0):
        """Add a bit to a column if it is there, and return whether it is new."""
        value &= ONES
        if column >= self.bits or value in (0, ONES) or not either(value, self.present) or either(value, self.columns[column]):
            return False
        self.columns[column].append(value)
        self.rows.setdefault(value, row)
        return True

    def reduce(self):
        tried, again = set(), True
        while again:
            again = False
            for column, size in itertools.product(range(self.bits), (3, 2)):
                for some in itertools.combinations(self.columns[column], size):
                    if (column, some) in tried:
                        continue
                    tried.add((column, some))
                    total = some[0] ^ some[1] ^ (some[2] if size == 3 else 0)
                    row = 1 + max(self.rows[value] for value in some)
                    if total in (0, ONES) or row > self.deepest or not either(total, self.present):
                        continue
                    # Any of the bits can be the opposite, for ones that are always added to.
                    carries = []
                    for flips in itertools.product((0, ONES), repeat=size):
                        x, y, z = [value ^ flip for value, flip in zip(some, flips, strict=True)] + [0] * (3 - size)
                        carry = (x & y) | (y & z) | (x & z)
                        if carry not in (0, ONES) and either(carry, self.present):
                            carries.append(carry)
                    if not carries and column < self.bits - 1:
                        continue
                    parts = [x ^ y for x, y in itertools.combinations(some, 2)] if size == 3 else []
                    for value in (total, *carries, *parts):
                        self.found.setdefault(value, (column, row))
                    again |= self.put(column, total, row)
                    for carry in carries:
                        again |= self.put(column + 1, carry, row)

    def last(self, sums, down, starts=(0,)):
        """The two numbers whose sum has these bits, as far as there are any, and the carry into
        them, which is one of starts."""
        sums = [value & ONES for value in sums]
        best, steps = ([], [], 0), 0
        choices = []
        for column in self.columns:
            some = sorted(column, key=lambda value: self.rows[value] * (-1 if down else 1))
            choices.append([one for value in some for one in (value, value ^ ONES)] + [0, ONES])
        left = [(start, [], [], start) for start in reversed(starts)]
        while left and steps < MOST:
            steps += 1
            carry, a, b, start = left.pop()
            if len(a) > len(best[0]):
                best = a, b, start
            if len(a) == len(sums):
                break
            want, some = sums[len(a)] ^ carry, set(choices[len(a)])
            pairs = {}
            for x in choices[len(a)]:
                if x ^ want in some and (x ^ want, x) not in pairs:
                    pairs[x, x ^ want] = None
            for x, y in reversed(pairs):
                left.append(((x & y) | (carry & (x ^ y)), [*a, x], [*b, y], start))
        return best


def booth(columns, digits_of, number):
    """Start from the partial products of two signed numbers, where every two bits of the first pick
    0, 1, or 2 times the second one or its opposite. Returns {value: (column, digit)} of those, and
    {value: digit} of what picks."""
    picks, partial = {}, {}
    signed = [0, *digits_of]
    wide = [*number, *[number[-1]] * columns.bits]
    late = []
    for k in range(len(digits_of) // 2):
        low, middle, high = (value & ONES for value in signed[2 * k : 2 * k + 3])
        one = low ^ middle
        two = (high & ~middle & ~low) | (~high & middle & low & ONES)
        negative = high & ~(middle & low)
        for value in (one, two, negative, high ^ middle, middle & low, middle | low):
            picks.setdefault(value, k)
        for j in range(columns.bits - 2 * k):
            size = ((one & wide[j]) | (two & (wide[j - 1] if j else 0))) & ONES
            for value in (size ^ high, size ^ negative, *([size] if not j else [])):
                partial.setdefault(value, (2 * k + min(j, len(number)), k))
                if columns.put(2 * k + j, value):
                    late.append((2 * k + j + 1, value))
            partial.setdefault((wide[j] & ONES) ^ high, (2 * k + min(j, len(number)), k))
        # The 1 that makes the opposite of a number is combined with its lowest bit.
        lowest = one & wide[0] & ONES
        for value in (negative & ~lowest, high & ~lowest):
            partial.setdefault(value, (2 * k + 1, k))
            columns.put(2 * k + 1, value)
        columns.put(2 * k, negative)
    # Adding 1 moves a bit to the next column.
    for column, value in late:
        columns.put(column, value)
    return partial, picks


def grid(columns, a, b):
    """The same for a signed and an unsigned number, with an AND for each two bits"""
    partial, late = {}, []
    for (i, x), (j, y) in itertools.product(enumerate(a), enumerate(b)):
        value = x & y & ONES
        partial.setdefault(value, (i + j, j))
        if columns.put(i + j, value):
            late.append((i + j + 1, value))
    for column, value in late:
        columns.put(column, value)
    return partial
