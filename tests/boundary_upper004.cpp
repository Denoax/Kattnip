#include <algorithm>
#include <iostream>
#include <vector>

int main() {
    int n, x;
    if (!(std::cin >> n >> x)) return 0;
    std::vector<int> values(n);
    for (int& value : values) std::cin >> value;
    std::cout << (std::upper_bound(values.begin(), values.end(), x) - values.begin()) << '\n';
}
